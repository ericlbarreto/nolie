import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../../src/app.js";
import { twilioSignature } from "../../src/alerts/escalation/providers/signatures.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";

const BASE = "https://nolie.example";
const TWILIO_TOKEN = "twilio-auth-token";
const t0 = new Date("2026-11-19T12:00:00.000Z").getTime();

let app: FastifyInstance;
let repo: InMemoryRepository;
let nowMs: number;
let incident: Incident;

const events = (id: string): DeviceEvent[] => [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: `${id}-1`, impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: `${id}-2`, incident_ref: `${id}-1`, mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: `${id}-3`, incident_ref: `${id}-1`, impact_g: 8.9 },
];

const current = async () => (await repo.getIncident(incident.id))!;
const stepOf = async (order: number) => (await current()).escalation!.steps.find((s) => s.order === order)!;

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  app = await buildApp({
    repository: repo,
    clock: () => new Date(nowMs),
    webhooks: {
      twilio: { authToken: TWILIO_TOKEN, publicBaseUrl: BASE },
    },
  });
  for (const event of events("b1")) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick(); // Maria, step 1
  nowMs += 121_000;
  await app.conductor.tick(); // Pedro, step 2
  incident = (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
});

function twilioPost(path: string, fields: Record<string, string>, options: { badSignature?: boolean } = {}) {
  const signature = options.badSignature ? "AAAA" : twilioSignature(TWILIO_TOKEN, `${BASE}${path}`, fields);
  return app.inject({
    method: "POST",
    url: path,
    payload: new URLSearchParams(fields).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
  });
}

const status = (state: string, order = 1) => ({
  entry: [{ changes: [{ value: { statuses: [{ id: "wamid.1", status: state, biz_opaque_callback_data: `${incident.id}:${order}` }] } }] }],
});

describe("both steps were sent", () => {
  it("starts from the escalating incident of the setup", async () => {
    expect((await current()).status).toBe("escalating");
    expect((await stepOf(1)).status).toBe("sent");
    expect((await stepOf(2)).status).toBe("sent");
  });
});

describe("Twilio: the caregiver presses a key", () => {
  const path = () => `/api/webhooks/twilio/voice/gather?incident=${incident.id}&order=2`;

  it("pressing 1 marks the step answered and acknowledges the incident", async () => {
    const response = await twilioPost(path(), { CallSid: "CA1", Digits: "1" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/xml");
    expect(response.body).toContain("A família foi avisada");
    const after = await current();
    expect(after.status).toBe("acknowledged");
    expect((await stepOf(2)).status).toBe("answered");
    expect(after.timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(["step_answered", "acknowledged"]));
  });

  it("any other key changes nothing", async () => {
    const response = await twilioPost(path(), { CallSid: "CA1", Digits: "2" });
    expect(response.statusCode).toBe(200);
    expect((await current()).status).toBe("escalating");
  });

  it("refuses a request with a wrong signature and changes nothing", async () => {
    const response = await twilioPost(path(), { CallSid: "CA1", Digits: "1" }, { badSignature: true });
    expect(response.statusCode).toBe(403);
    expect((await current()).status).toBe("escalating");
  });

  it("an unknown incident is answered politely and changes nothing", async () => {
    const response = await twilioPost("/api/webhooks/twilio/voice/gather?incident=nope&order=2", { Digits: "1" });
    expect(response.statusCode).toBe(200);
    expect((await current()).status).toBe("escalating");
  });
});

describe("Twilio: call progress", () => {
  const path = () => `/api/webhooks/twilio/voice/status?incident=${incident.id}&order=2`;

  it("an answered call is recorded as delivered", async () => {
    expect((await twilioPost(path(), { CallStatus: "in-progress" })).statusCode).toBe(204);
    expect((await stepOf(2)).status).toBe("delivered");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_delivered", text: "Ligação atendida" });
  });

  it("a call nobody answered is recorded as failed, and the incident keeps escalating", async () => {
    await twilioPost(path(), { CallStatus: "no-answer" });
    expect((await stepOf(2)).status).toBe("failed");
    expect((await current()).status).toBe("escalating");
  });

  it("a finished call after it was answered by key does not undo the answer", async () => {
    await twilioPost(`/api/webhooks/twilio/voice/gather?incident=${incident.id}&order=2`, { Digits: "1" });
    await twilioPost(path(), { CallStatus: "no-answer" });
    expect((await stepOf(2)).status).toBe("answered");
  });
});

describe("the rest of the API", () => {
  it("does not break JSON parsing in the rest of the API", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/incidents/${incident.id}/ack`,
      payload: { caregiver_id: DEMO_CAREGIVERS.maria },
    });
    expect(response.statusCode).toBe(200);
  });
});

describe("Twilio: WhatsApp message progress", () => {
  const path = () => `/api/webhooks/twilio/whatsapp/status?incident=${incident.id}&order=1`;

  it("delivered then read moves the step forward", async () => {
    expect((await twilioPost(path(), { MessageStatus: "delivered" })).statusCode).toBe(204);
    expect((await stepOf(1)).status).toBe("delivered");
    await twilioPost(path(), { MessageStatus: "read" });
    expect((await stepOf(1)).status).toBe("read");
  });

  it("a late delivered after read does not go backwards", async () => {
    await twilioPost(path(), { MessageStatus: "read" });
    await twilioPost(path(), { MessageStatus: "delivered" });
    expect((await stepOf(1)).status).toBe("read");
  });

  it("undelivered or failed marks the step failed with Twilio's error code", async () => {
    await twilioPost(path(), { MessageStatus: "undelivered", ErrorCode: "63016" });
    expect((await stepOf(1)).status).toBe("failed");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_failed" });
  });

  it("queued and sent change nothing", async () => {
    await twilioPost(path(), { MessageStatus: "sent" });
    expect((await stepOf(1)).status).toBe("sent");
  });

  it("refuses a wrong signature", async () => {
    expect((await twilioPost(path(), { MessageStatus: "read" }, { badSignature: true })).statusCode).toBe(403);
    expect((await stepOf(1)).status).toBe("sent");
  });
});

describe("Twilio: the call script", () => {
  const path = () =>
    `/api/webhooks/twilio/voice/twiml?incident=${incident.id}&order=2&name=${encodeURIComponent("Seu José")}&loc=${encodeURIComponent("na sala")}`;

  it("serves what the caregiver hears, with the key that confirms", async () => {
    const response = await twilioPost(path(), { CallSid: "CA1" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/xml");
    expect(response.body).toContain("Seu José pode ter caído, na sala");
    expect(response.body).toContain(`${BASE}/api/webhooks/twilio/voice/gather?incident=${incident.id}&amp;order=2`);
  });

  it("refuses a wrong signature", async () => {
    expect((await twilioPost(path(), { CallSid: "CA1" }, { badSignature: true })).statusCode).toBe(403);
  });
});

describe("Twilio trial: requests without a signature", () => {
  const path = () => `/api/webhooks/twilio/voice/twiml?incident=${incident.id}&order=2&name=A&loc=b`;
  const unsigned = () =>
    app.inject({
      method: "POST",
      url: path(),
      payload: "CallSid=CA1",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });

  it("are refused by default", async () => {
    expect((await unsigned()).statusCode).toBe(403);
  });

  it("are accepted only when allowUnsigned is set, and a wrong signature is still refused", async () => {
    const trialApp = await buildApp({
      repository: repo,
      webhooks: { twilio: { authToken: TWILIO_TOKEN, publicBaseUrl: BASE, allowUnsigned: true } },
    });
    const ok = await trialApp.inject({ method: "POST", url: path(), payload: "CallSid=CA1", headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(ok.statusCode).toBe(200);
    const bad = await trialApp.inject({
      method: "POST",
      url: path(),
      payload: "CallSid=CA1",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": "AAAA" },
    });
    expect(bad.statusCode).toBe(403);
  });
});
