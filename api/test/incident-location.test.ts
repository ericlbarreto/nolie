import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { createSimulatedAdapters } from "../src/alerts/escalation/adapters/simulated.js";
import { createWhatsAppMessageAdapter } from "../src/alerts/escalation/providers/whatsapp-message.js";
import type { WhatsAppClient } from "../src/alerts/escalation/providers/whatsapp-client.js";
import type { IncidentContext } from "../src/alerts/escalation/types.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import type { Incident } from "../src/db/types.js";
import { IncidentService } from "../src/alerts/incident/service.js";
import { EventBus } from "../src/services/bus.js";

const t0 = new Date("2026-11-21T15:00:00.000Z");

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 },
];

let repo: InMemoryRepository;
let contexts: IncidentContext[];

async function fall(app: FastifyInstance): Promise<Incident> {
  for (const event of events) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick();
  return (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
}

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  contexts = [];
});

const build = () =>
  buildApp({
    repository: repo,
    clock: () => t0,
    adapters: createSimulatedAdapters({ onSend: (_step, context) => contexts.push(context) }),
  });

describe("the incident knows where it happened", () => {
  it("records the phone's last location, with its age, when a fall opens the incident", async () => {
    const app = await build();
    const posted = await app.inject({
      method: "POST",
      url: `/api/persons/${DEMO_PERSON_ID}/location`,
      payload: { lat: -23.55, lng: -46.63, accuracy_m: 10, captured_at: "2026-11-21T14:57:00.000Z" },
    });
    expect(posted.statusCode).toBe(200);
    const incident = await fall(app);
    expect(incident.location).toMatchObject({ source: "phone", lat: -23.55, lng: -46.63, age_s_at_open: 180 });
    const view = await app.inject({ method: "GET", url: `/api/incidents/${incident.id}` });
    expect(view.json().location).toMatchObject({ source: "phone", age_s_at_open: 180 });
  });

  it("falls back to the registered address when the phone never reported", async () => {
    const app = await build();
    const incident = await fall(app);
    expect(incident.location).toMatchObject({ source: "registered", address: "Rua das Flores, 120, Centro" });
  });

  it("gives the family the place in words, and the link only for written messages", async () => {
    const app = await build();
    await app.inject({
      method: "POST",
      url: `/api/persons/${DEMO_PERSON_ID}/location`,
      payload: { lat: -23.55, lng: -46.63, captured_at: "2026-11-21T14:57:00.000Z" },
    });
    await fall(app);
    expect(contexts[0]!.locationText).toBe("última localização do celular, há 3 min");
    expect(contexts[0]!.locationLink).toBe("https://maps.google.com/?q=-23.55,-46.63");
  });

  it("a second step says a larger age than the first", async () => {
    let nowMs = t0.getTime();
    const app = await buildApp({
      repository: repo,
      clock: () => new Date(nowMs),
      adapters: createSimulatedAdapters({ onSend: (_step, context) => contexts.push(context) }),
    });
    await app.inject({
      method: "POST",
      url: `/api/persons/${DEMO_PERSON_ID}/location`,
      payload: { lat: -23.55, lng: -46.63, captured_at: "2026-11-21T14:57:00.000Z" },
    });
    await fall(app);
    nowMs += 121_000;
    await app.conductor.tick();
    expect(contexts.map((c) => c.locationText)).toEqual([
      "última localização do celular, há 3 min",
      "última localização do celular, há 5 min",
    ]);
  });

  it("a later location does not change the place of an incident that is already open", async () => {
    const app = await build();
    const incident = await fall(app);
    await app.inject({ method: "POST", url: `/api/persons/${DEMO_PERSON_ID}/location`, payload: { lat: 9, lng: 9 } });
    expect((await repo.getIncident(incident.id))!.location?.source).toBe("registered");
  });
});

describe("the WhatsApp message carries the link", () => {
  const client = (sent: string[][]): WhatsAppClient => ({
    async sendTemplate(options) {
      sent.push(options.params);
      return { ok: true, id: "wamid.1" };
    },
  });
  const step = { order: 1, caregiver_id: "cg_maria", channel: "whatsapp_message" as const, wait_s: 120, status: "sending" as const };
  const context = (extra: Partial<IncidentContext>): IncidentContext => ({
    incident: { id: "inc-1" } as Incident,
    person: { person_id: "p", display_name: "Seu José" },
    caregiver: { caregiver_id: "cg_maria", name: "Maria", phone: "+5511999990001" },
    membership: {} as IncidentContext["membership"],
    at: t0,
    locationText: "última localização do celular, há 3 min",
    ...extra,
  });

  it("puts the map link after the place", async () => {
    const sent: string[][] = [];
    const adapter = createWhatsAppMessageAdapter({ client: client(sent), template: "queda_detectada" });
    await adapter.send(step, context({ locationLink: "https://maps.google.com/?q=1,2" }));
    expect(sent[0]![1]).toBe("última localização do celular, há 3 min https://maps.google.com/?q=1,2");
  });

  it("sends only the place when there is no link", async () => {
    const sent: string[][] = [];
    const adapter = createWhatsAppMessageAdapter({ client: client(sent), template: "queda_detectada" });
    await adapter.send(step, context({ locationText: "na sala" }));
    expect(sent[0]![1]).toBe("na sala");
  });
});

describe("when the locator breaks", () => {
  it("still opens the incident, and logs a warning", async () => {
    const warnings: string[] = [];
    const service = new IncidentService({
      repo,
      bus: new EventBus(),
      clock: () => t0,
      locate: async () => {
        throw new Error("boom");
      },
      logger: { warn: (message) => warnings.push(message) },
    });
    await service.handleDeviceEvent(events[0]!);
    const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(incident).toBeDefined();
    expect(incident!.location).toBeUndefined();
    expect(warnings.some((w) => w.includes("boom"))).toBe(true);
  });
});
