import type { DeviceEvent } from "@nolie/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { metaSignature } from "../../src/alerts/escalation/providers/signatures.js";
import type { ChannelAdapter } from "../../src/alerts/escalation/types.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";

const APP_SECRET = "meta-app-secret";
let app: FastifyInstance;
let repo: InMemoryRepository;
let incident: Incident;
let resends: number;
let resendOk: boolean;

const adapter: ChannelAdapter = {
  channel: "whatsapp_message",
  async send() { return { status: "sent", provider_ref: "wamid.buttons", detail: "WhatsApp enviado para Maria" }; },
  async resendOutsideWindow() {
    resends++;
    return resendOk ? { status: "sent", provider_ref: "wamid.template", detail: "WhatsApp enviado para Maria" } : { status: "failed", detail: "recusado" };
  },
};

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "w-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "w-2", incident_ref: "w-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "w-3", incident_ref: "w-1", impact_g: 8.9 },
];

beforeEach(async () => {
  resends = 0;
  resendOk = true;
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  app = await buildApp({ repository: repo, adapters: { whatsapp_message: adapter }, webhooks: { whatsapp: { appSecret: APP_SECRET, verifyToken: "verify-token-123" } } });
  for (const e of events) await app.incidents.handleDeviceEvent(e);
  await app.conductor.tick(); // Maria, WhatsApp
  incident = (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
});
afterEach(async () => app.close());

const step1 = async () => (await repo.getIncident(incident.id))!.escalation!.steps.find((s) => s.order === 1)!;
function failed(code: number, title: string) {
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: "wamid.buttons", status: "failed", biz_opaque_callback_data: `${incident.id}:1`, errors: [{ code, title }] }] } }] }] });
  return app.inject({ method: "POST", url: "/api/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature(APP_SECRET, raw) } });
}

describe("a late 131047 refusal of the buttons", () => {
  it("resends the step as the template and records it in the timeline", async () => {
    expect((await failed(131047, "Re-engagement message")).statusCode).toBe(200);
    expect(resends).toBe(1);
    expect(await step1()).toMatchObject({ status: "sent", provider_ref: "wamid.template" });
    const last = (await repo.getIncident(incident.id))!.timeline.at(-1)!;
    expect(last).toMatchObject({ kind: "step_sent", text: "WhatsApp fora da janela: reenviado como modelo", data: { order: 1, resent: "template" } });
  });

  it("resends only once; a second refusal marks the step failed", async () => {
    await failed(131047, "Re-engagement message");
    await failed(131047, "Re-engagement message");
    expect(resends).toBe(1);
    expect((await step1()).status).toBe("failed");
  });

  it("marks the step failed when the resend fails too", async () => {
    resendOk = false;
    await failed(131047, "Re-engagement message");
    expect(await step1()).toMatchObject({ status: "failed" });
  });

  it("any other error only marks the step failed", async () => {
    await failed(131026, "Message undeliverable");
    expect(resends).toBe(0);
    expect((await step1()).status).toBe("failed");
  });
});
