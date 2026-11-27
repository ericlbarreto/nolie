import Fastify from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import { registerWebhookRoutes } from "../../src/routes/webhooks.js";
import type { InboundMessage } from "../../src/agent/channels/whatsapp/inbound.js";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../../src/app.js";
import { metaSignature } from "../../src/alerts/escalation/providers/signatures.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";

const BASE = "https://nolie.example";
const APP_SECRET = "meta-app-secret";
const VERIFY = "verify-token-123";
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
      whatsapp: { appSecret: APP_SECRET, verifyToken: VERIFY },
    },
  });
  for (const event of events("b1")) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick(); // Maria, step 1
  nowMs += 121_000;
  await app.conductor.tick(); // Pedro, step 2
  incident = (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
});

function metaPost(payload: unknown, options: { badSignature?: boolean } = {}) {
  const raw = JSON.stringify(payload);
  return app.inject({
    method: "POST",
    url: "/api/webhooks/whatsapp",
    payload: raw,
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": options.badSignature ? "sha256=00" : metaSignature(APP_SECRET, raw),
    },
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

describe("WhatsApp webhook", () => {
  it("answers Meta's setup check with the challenge, and refuses a wrong token", async () => {
    const ok = await app.inject({ method: "GET", url: `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=777` });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe("777");
    const bad = await app.inject({ method: "GET", url: "/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=777" });
    expect(bad.statusCode).toBe(403);
  });

  it("delivered then read moves the step forward and writes the timeline", async () => {
    expect((await metaPost(status("delivered"))).statusCode).toBe(200);
    expect((await stepOf(1)).status).toBe("delivered");
    await metaPost(status("read"));
    expect((await stepOf(1)).status).toBe("read");
    expect((await current()).timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(["step_delivered", "step_read"]));
  });

  it("a late delivered receipt after read does not go backwards", async () => {
    await metaPost(status("read"));
    await metaPost(status("delivered"));
    expect((await stepOf(1)).status).toBe("read");
  });

  it("a failed receipt marks the step failed with Meta's reason", async () => {
    const payload = status("failed");
    (payload.entry[0]!.changes[0]!.value.statuses[0] as { errors?: unknown }).errors = [{ title: "Message undeliverable" }];
    await metaPost(payload);
    expect((await stepOf(1)).status).toBe("failed");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_failed", text: "Message undeliverable" });
  });

  it("ignores a status without our callback data and a sent receipt", async () => {
    await metaPost({ entry: [{ changes: [{ value: { statuses: [{ id: "x", status: "delivered" }] } }] }] });
    await metaPost(status("sent"));
    expect((await stepOf(1)).status).toBe("sent");
  });

  it("refuses a body with a wrong signature", async () => {
    const response = await metaPost(status("read"), { badSignature: true });
    expect(response.statusCode).toBe(403);
    expect((await stepOf(1)).status).toBe("sent");
  });
});

describe("inbound messages and our number", () => {
  const payload = (to: string) => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: to }, messages: [{ id: `wamid.${to}`, from: "5589988161225", timestamp: "1", type: "text", text: { body: "oi" } }] } }] }] });
  async function post(phoneNumberId: string | undefined, to: string) {
    const got: InboundMessage[] = [];
    const server = Fastify();
    registerWebhookRoutes(server, {} as never, {} as never, { whatsapp: { appSecret: APP_SECRET, verifyToken: VERIFY, phoneNumberId, onMessages: async (m) => { got.push(...m); } } });
    const body = JSON.stringify(payload(to));
    const res = await server.inject({ method: "POST", url: "/api/webhooks/whatsapp", payload: body, headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature(APP_SECRET, body) } });
    await server.close();
    return { status: res.statusCode, got };
  }
  it("passes on only the messages sent to the configured number", async () => {
    expect((await post("111", "111")).got.map((m) => m.id)).toEqual(["wamid.111"]);
    const other = await post("111", "222");
    expect(other.status).toBe(200);
    expect(other.got).toEqual([]);
  });
  it("behaves as before when no number is configured", async () => {
    expect((await post(undefined, "222")).got.map((m) => m.id)).toEqual(["wamid.222"]);
  });
});
