import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { dayTimelineSchema, overviewSchema, type DeviceEvent } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";

const t0 = new Date("2026-11-21T15:00:00.000Z"); // 12:00 in Brasília
let nowMs: number;
let app: FastifyInstance;
let repo: InMemoryRepository;

const overview = (personId = DEMO_PERSON_ID) => app.inject({ method: "GET", url: `/api/persons/${personId}/overview` });
const timeline = (query = "") => app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/timeline${query}` });

async function fall(tag: string, finish: "confirm" | "cancel" | "dismiss"): Promise<void> {
  const send = (event: DeviceEvent) => app.incidents.handleDeviceEvent(event);
  await send({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: `${tag}-1`, impact_g: 8.9 });
  await send({
    type: "fall_checked",
    device_id: DEMO_DEVICE_ID,
    id: `${tag}-2`,
    incident_ref: `${tag}-1`,
    mad_g: 0.01,
    gyro_median_dps: finish === "dismiss" ? 400 : 3,
    calm: finish !== "dismiss",
  });
  if (finish === "confirm") await send({ type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: `${tag}-3`, incident_ref: `${tag}-1`, impact_g: 8.9 });
  if (finish === "cancel") await send({ type: "fall_cancelled", device_id: DEMO_DEVICE_ID, id: `${tag}-3`, incident_ref: `${tag}-1` });
}

async function closeAs(resolution: string): Promise<void> {
  const [open] = await repo.findNonFinalByPerson(DEMO_PERSON_ID);
  await app.inject({
    method: "POST",
    url: `/api/incidents/${open!.id}/resolve`,
    payload: { caregiver_id: DEMO_CAREGIVERS.maria, resolution },
  });
}

async function closeAsFalseAlarm(): Promise<void> {
  const [open] = await repo.findNonFinalByPerson(DEMO_PERSON_ID);
  await app.inject({
    method: "POST",
    url: `/api/incidents/${open!.id}/false-alarm`,
    payload: { caregiver_id: DEMO_CAREGIVERS.maria },
  });
}

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0.getTime();
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs) });
});

describe("overview", () => {
  it("describes the person, the wristband, the members and the policy for the home screen", async () => {
    const response = await overview();
    expect(response.statusCode).toBe(200);
    const body = overviewSchema.parse(response.json());
    expect(body.person).toMatchObject({ person_id: DEMO_PERSON_ID, display_name: "Seu José", age: 78 });
    expect(body.device).toMatchObject({ device_id: DEMO_DEVICE_ID, online: false });
    expect(body.active_incident).toBeNull();
    expect(body.members.map((m) => [m.name, m.channels])).toEqual(
      expect.arrayContaining([["Maria", ["whatsapp_message"]], ["Pedro", ["phone_call", "whatsapp_call"]]]),
    );
    expect(body.policy?.steps.map((s) => [s.order, s.caregiver_name, s.channel])).toEqual([
      [1, "Maria", "whatsapp_message"],
      [2, "Pedro", "phone_call"],
    ]);
    expect(body.last_7_days).toEqual({ falls: 0, sos: 0, false_alarms: 0, total: 0 });
  });

  it("shows the wristband online after a heartbeat, with its battery", async () => {
    await app.incidents.handleDeviceEvent({ type: "heartbeat", device_id: DEMO_DEVICE_ID, id: "b1-1", battery: 77, wifi_rssi: -55 });
    expect((await overview()).json().device).toMatchObject({ online: true, battery: 77, wifi_rssi: -55 });
    nowMs += 4 * 60 * 1000;
    expect((await overview()).json().device.online).toBe(false);
  });

  it("a heartbeat without battery updates last_seen_at and keeps the battery", async () => {
    await app.incidents.handleDeviceEvent({ type: "heartbeat", device_id: DEMO_DEVICE_ID, id: "b1-1", battery: 77 });
    nowMs += 60 * 1000;
    await app.incidents.handleDeviceEvent({ type: "heartbeat", device_id: DEMO_DEVICE_ID, id: "b1-2" });
    expect((await overview()).json().device).toMatchObject({ online: true, battery: 77 });
  });

  it("includes the active incident", async () => {
    await fall("b1", "confirm");
    const body = (await overview()).json();
    expect(body.active_incident).toMatchObject({ status: "escalating", type: "fall" });
  });

  it("counts the last 7 days: real falls apart from false alarms", async () => {
    await fall("b1", "confirm");
    await closeAsFalseAlarm(); // false alarm 1
    await fall("b2", "confirm");
    await closeAs("help_arrived"); // a real fall
    await fall("b3", "cancel"); // false alarm 2: cancelled on the wristband
    await fall("b4", "dismiss"); // false alarm 3: normal movement
    await app.incidents.handleDeviceEvent({ type: "sos", device_id: DEMO_DEVICE_ID, id: "b5-1" }); // a real SOS
    expect((await overview()).json().last_7_days).toEqual({ falls: 1, sos: 1, false_alarms: 3, total: 5 });
  });

  it("does not count incidents older than 7 days", async () => {
    await fall("b1", "confirm");
    nowMs += 8 * 24 * 60 * 60 * 1000;
    expect((await overview()).json().last_7_days.total).toBe(0);
  });

  it("answers 404 for an unknown person", async () => {
    expect((await overview("nobody")).statusCode).toBe(404);
  });
});

describe("day timeline", () => {
  it("lists the incidents of today in order, with a readable title", async () => {
    await fall("b1", "confirm");
    await closeAsFalseAlarm();
    nowMs += 60 * 60 * 1000;
    await fall("b2", "confirm");
    const body = dayTimelineSchema.parse((await timeline()).json());
    expect(body.date).toBe("2026-11-21");
    expect(body.items.map((i) => [i.at, i.title])).toEqual([
      ["2026-11-21T15:00:00.000Z", "Possível queda: falso alarme"],
      ["2026-11-21T16:00:00.000Z", "Possível queda: avisando a família"],
    ]);
    expect(body.items[0]).toMatchObject({ kind: "incident", type: "fall", status: "resolved", resolution: "false_alarm", address: "Rua das Flores, 120, Centro" });
  });

  it("uses Brasília days: 01:00 UTC belongs to the evening before", async () => {
    nowMs = new Date("2026-11-22T01:00:00.000Z").getTime(); // 22:00 on the 21st in Brasília
    await fall("b1", "confirm");
    expect((await timeline("?date=2026-11-21")).json().items).toHaveLength(1);
    expect((await timeline("?date=2026-11-22")).json().items).toHaveLength(0);
  });

  it("is empty on a day with nothing, and defaults to today", async () => {
    await fall("b1", "confirm");
    expect((await timeline("?date=2026-11-20")).json()).toEqual({ date: "2026-11-20", items: [] });
    expect((await timeline()).json().items).toHaveLength(1);
  });

  it("rejects a bad date and an unknown person", async () => {
    expect((await timeline("?date=yesterday")).statusCode).toBe(400);
    expect((await timeline("?date=2026-13-45")).statusCode).toBe(400);
    expect((await timeline("?date=2026-02-30")).statusCode).toBe(400);
    const missing = await app.inject({ method: "GET", url: "/api/persons/nobody/timeline" });
    expect(missing.statusCode).toBe(404);
  });
});

describe("the demo token", () => {
  it("protects both reads when it is set", async () => {
    const protectedApp = await buildApp({ repository: repo, demoToken: "demo-secret-1" });
    for (const url of [`/api/persons/${DEMO_PERSON_ID}/overview`, `/api/persons/${DEMO_PERSON_ID}/timeline`]) {
      expect((await protectedApp.inject({ method: "GET", url })).statusCode).toBe(401);
      const ok = await protectedApp.inject({ method: "GET", url, headers: { authorization: "Bearer demo-secret-1" } });
      expect(ok.statusCode).toBe(200);
    }
  });
});
