import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent, ServerCommand } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { toDisplayText } from "../src/commands/visor.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";

const t0 = Date.parse("2026-11-21T15:00:00.000Z");
let nowMs: number;
let app: FastifyInstance;
let repo: InMemoryRepository;
let shown: string[];

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const texts = () => shown.slice();
async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting for the condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function build(options: { devEndpoints?: boolean } = {}): Promise<void> {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  shown = [];
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs), devEndpoints: options.devEndpoints });
  app.commands.attach(DEMO_DEVICE_ID, (c: ServerCommand) => {
    if (c.name === "show_message") shown.push(c.args.text);
  });
}

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 },
];

beforeEach(async () => {
  await build();
});

describe("toDisplayText", () => {
  it("drops accents, quotes and backslashes", () => {
    expect(toDisplayText("João Álvaro")).toBe("Joao Alvaro");
    expect(toDisplayText('di"z\\x')).toBe("diz" + "x");
  });
});

describe("what the person reads on the wristband", () => {
  it("follows the escalation: who was told, who was called, who saw it, and that it ended", async () => {
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await settle();
    expect(texts()).toEqual([]); // nobody was told yet

    await app.conductor.tick();
    await settle();
    expect(texts()).toEqual(["Avisamos Maria"]);

    nowMs += 121_000;
    await app.conductor.tick();
    await settle();
    expect(texts()).toEqual(["Avisamos Maria", "Ligando para Pedro"]);

    const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    await app.incidents.caregiverAction(incident!.id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.pedro });
    await until(() => texts().at(-1) === "Pedro viu o alerta");

    await app.incidents.caregiverAction(incident!.id, { type: "resolve", caregiver_id: DEMO_CAREGIVERS.pedro, resolution: "help_arrived" });
    await until(() => texts().at(-1) === "Alerta encerrado");
  });

  it("says who saw the alert even when a later step is still pending", async () => {
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    await until(() => texts().length === 1);
    const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    await app.incidents.caregiverAction(incident!.id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.maria });
    await until(() => texts().includes("Maria viu o alerta"));
  });

  it("says the alert ended when it is resolved with steps still pending", async () => {
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    await until(() => texts().length === 1);
    const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    await app.incidents.caregiverAction(incident!.id, { type: "resolve", caregiver_id: DEMO_CAREGIVERS.maria, resolution: "help_arrived" });
    await until(() => texts().includes("Alerta encerrado"));
  });

  it("says nothing for a cancelled incident", async () => {
    await app.incidents.handleDeviceEvent(events[0]!);
    await app.incidents.handleDeviceEvent({ type: "fall_cancelled", device_id: DEMO_DEVICE_ID, id: "b1-4", incident_ref: "b1-1" } as DeviceEvent);
    await settle();
    expect(texts()).toEqual([]);
  });

  it("shows the SAMU guidance", async () => {
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    nowMs += 121_000;
    await app.conductor.tick();
    nowMs += 241_000;
    await app.conductor.tick();
    await settle();
    expect(texts().at(-1)).toBe("Ligue para o SAMU 192");
  });

  it("writes names without accents", async () => {
    await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.maria, name: "João", phone: "+5511999990001" });
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    await settle();
    expect(texts()).toEqual(["Avisamos Joao"]);
  });

  it("does not repeat a message when the same change is published twice", async () => {
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    app.incidents.publishIncident(incident!, new Date(nowMs));
    app.incidents.publishIncident(incident!, new Date(nowMs));
    await settle();
    expect(texts()).toEqual(["Avisamos Maria"]);
  });
});

describe("the development route for commands", () => {
  it("sends a command to a wristband, and does not exist without DEV_ENDPOINTS", async () => {
    const body = { name: "show_message", args: { text: "teste", seconds: 5 } };
    const closed = await app.inject({ method: "POST", url: `/api/dev/devices/${DEMO_DEVICE_ID}/commands`, payload: body });
    expect(closed.statusCode).toBe(404);

    await build({ devEndpoints: true });
    const response = await app.inject({ method: "POST", url: `/api/dev/devices/${DEMO_DEVICE_ID}/commands`, payload: body });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ type: "command", name: "show_message" });
    expect(texts()).toEqual(["teste"]);

    const bad = await app.inject({ method: "POST", url: `/api/dev/devices/${DEMO_DEVICE_ID}/commands`, payload: { name: "reboot", args: {} } });
    expect(bad.statusCode).toBe(400);
  });
});

describe("structured fields for the redesigned wristband", () => {
  it("each change also says what kind it is, who it is about and the escalation in order, valid for the contract", async () => {
    const all: Array<Record<string, unknown>> = [];
    app.commands.attach(DEMO_DEVICE_ID, (c: ServerCommand) => {
      if (c.name === "show_message") all.push(c.args as Record<string, unknown>);
    });
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    await until(() => all.length > 0);
    const first = all[0]!;
    expect(first.text).toBeTruthy();                       // the old text is still there for the old firmware
    expect(["notified", "calling"]).toContain(first.kind);
    expect(first.chip).toBe("Possível queda");
    expect(typeof first.who).toBe("string");
    const steps = String(first.steps).split(";");
    expect(steps.at(-1)).toBe("SAMU 192||later");
    expect(steps.filter((s) => s.endsWith("|now"))).toHaveLength(1);
    expect(steps.find((s) => s.endsWith("|now"))!.startsWith(`${first.who}|`)).toBe(true);
    const { serverCommandSchema } = await import("@nolie/shared");
    expect(serverCommandSchema.safeParse({ type: "command", id: "cmd_1", name: "show_message", args: first, expires_at: new Date().toISOString() }).success).toBe(true);
  });

  it("'Tô bem' on the wristband while the family is being alerted ends the alert, and the wristband hears it ended", async () => {
    const kinds: unknown[] = [];
    app.commands.attach(DEMO_DEVICE_ID, (c: ServerCommand) => {
      if (c.name === "show_message") kinds.push((c.args as Record<string, unknown>).kind);
    });
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    await app.incidents.handleDeviceEvent({ type: "triage_answer", device_id: DEMO_DEVICE_ID, id: "b1-9", incident_ref: "b1-1", answer: "ok" });
    await until(() => kinds.includes("resolved"));
    const list = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(list[0]!.status).toBe("resolved");
    expect(list[0]!.resolution).toBe("ok_confirmed");
  });
});
