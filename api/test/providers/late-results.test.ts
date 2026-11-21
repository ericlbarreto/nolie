import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../../src/app.js";
import { createSimulatedAdapters } from "../../src/alerts/escalation/adapters/simulated.js";
import type { ChannelAdapter } from "../../src/alerts/escalation/types.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";

const t0 = new Date("2026-11-19T12:00:00.000Z");

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 },
];

let repo: InMemoryRepository;
let app: FastifyInstance;

const incidentOf = async () => (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
const ack = async () =>
  app.incidents.caregiverAction((await incidentOf()).id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.maria });

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
});

describe("a caregiver acts while a step is going out", () => {
  it("does not send when the incident was acknowledged after the step was claimed", async () => {
    let armed = false;
    const spy = new Proxy(repo, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop === "getPerson" && typeof value === "function") {
          return async (...args: unknown[]) => {
            if (armed) {
              armed = false;
              await ack(); // lands between the claim and the send
            }
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    let sends = 0;
    app = await buildApp({
      repository: spy,
      clock: () => t0,
      adapters: createSimulatedAdapters({ onSend: () => sends++ }),
    });
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    armed = true;
    await app.conductor.tick();

    expect(sends).toBe(0);
    const incident = await incidentOf();
    expect(incident.status).toBe("acknowledged");
    expect(incident.escalation!.steps[0]).toMatchObject({ status: "skipped", detail: "Não enviado: alguém já respondeu ao incidente" });
    expect(incident.escalation!.next_due_at).toBeUndefined();
  });

  it("records the result of a send that was already in flight, and schedules nothing more", async () => {
    const adapter: ChannelAdapter = {
      channel: "whatsapp_message",
      async send() {
        await ack(); // the answer arrives while the message is being sent
        return { status: "sent", provider_ref: "wamid.9", detail: "WhatsApp enviado" };
      },
    };
    app = await buildApp({ repository: repo, clock: () => t0, adapters: { whatsapp_message: adapter } });
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();

    const incident = await incidentOf();
    expect(incident.status).toBe("acknowledged");
    expect(incident.escalation!.steps[0]).toMatchObject({ status: "sent", provider_ref: "wamid.9" });
    expect(incident.timeline.map((t) => t.kind)).toContain("step_sent");
    expect(incident.escalation!.next_due_at).toBeUndefined();
  });
});
