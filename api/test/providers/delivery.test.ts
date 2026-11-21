import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../../src/app.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";

const t0 = new Date("2026-11-19T12:00:00.000Z").getTime();

let app: FastifyInstance;
let repo: InMemoryRepository;
let nowMs: number;
let incident: Incident;

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 },
];

const current = async () => (await repo.getIncident(incident.id))!;
const stepOf = async (order: number) => (await current()).escalation!.steps.find((s) => s.order === order)!;

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs) });
  for (const event of events) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick(); // step 1: Maria, WhatsApp (simulated)
  nowMs += 121_000;
  await app.conductor.tick(); // step 2: Pedro, call (simulated)
  incident = (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
});

describe("markAnswered", () => {
  it("marks the sent step of that caregiver as answered and writes the text", async () => {
    const stored = await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.pedro, "Atendeu a ligação");
    expect(stored).toBeDefined();
    expect((await stepOf(2)).status).toBe("answered");
    expect((await stepOf(1)).status).toBe("sent");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_answered", text: "Atendeu a ligação", caregiver_id: DEMO_CAREGIVERS.pedro });
  });

  it("does nothing for a caregiver who was not sent a step, or twice for the same step", async () => {
    expect(await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.ana, "x")).toBeUndefined();
    await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.pedro, "primeira");
    expect(await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.pedro, "segunda")).toBeUndefined();
    expect((await current()).timeline.filter((t) => t.kind === "step_answered")).toHaveLength(1);
  });

  it("recordReply, the development helper, still works through it", async () => {
    await app.conductor.recordReply(incident.id, DEMO_CAREGIVERS.maria);
    expect((await stepOf(1)).status).toBe("answered");
    expect((await current()).timeline.at(-1)).toMatchObject({ text: "Respondeu ao aviso (simulado)" });
  });
});

describe("applyDelivery", () => {
  it("moves a sent step to delivered and then read, with a timeline entry each", async () => {
    await app.conductor.applyDelivery(incident.id, 1, "delivered");
    expect((await stepOf(1)).status).toBe("delivered");
    await app.conductor.applyDelivery(incident.id, 1, "read");
    expect((await stepOf(1)).status).toBe("read");
    expect((await current()).timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(["step_delivered", "step_read"]));
  });

  it("never goes backwards, and never changes an answered or failed step", async () => {
    await app.conductor.applyDelivery(incident.id, 1, "read");
    expect(await app.conductor.applyDelivery(incident.id, 1, "delivered")).toBeUndefined();
    expect((await stepOf(1)).status).toBe("read");
    await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.pedro, "atendeu");
    expect(await app.conductor.applyDelivery(incident.id, 2, "failed")).toBeUndefined();
    expect((await stepOf(2)).status).toBe("answered");
  });

  it("a failure after sending marks the step failed with the reason, and the incident keeps escalating", async () => {
    await app.conductor.applyDelivery(incident.id, 2, "failed", "Ligação não completada (no-answer)");
    expect((await stepOf(2)).status).toBe("failed");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_failed", text: "Ligação não completada (no-answer)" });
    expect((await current()).status).toBe("escalating");
  });

  it("ignores an unknown step or incident", async () => {
    expect(await app.conductor.applyDelivery(incident.id, 9, "delivered")).toBeUndefined();
    expect(await app.conductor.applyDelivery("nope", 1, "delivered")).toBeUndefined();
  });

  it("also records a receipt that arrives after the incident was acknowledged", async () => {
    await app.incidents.caregiverAction(incident.id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.maria });
    await app.conductor.applyDelivery(incident.id, 1, "read");
    expect((await stepOf(1)).status).toBe("read");
  });
});
