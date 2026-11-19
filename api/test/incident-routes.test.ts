import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { incidentViewSchema } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import type { Incident } from "../src/db/types.js";
import { draftIncident } from "./helpers/incidents.js";

const now = new Date("2026-11-19T12:10:00.000Z");
let app: FastifyInstance;
let repo: InMemoryRepository;

async function make(options: { demoToken?: string } = {}): Promise<void> {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  app = await buildApp({ repository: repo, clock: () => now, ...options });
}

async function createIncident(over: Parameters<typeof draftIncident>[0] = {}): Promise<Incident> {
  return repo.createIncident(draftIncident({ key: `d:${Math.random()}`, ...over }));
}

afterEach(async () => {
  await app.close();
});

describe("GET /api/persons/:id/status", () => {
  beforeEach(() => make());

  it("shows the wristband offline until it reports", async () => {
    const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/status` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      person_id: DEMO_PERSON_ID,
      device: { device_id: DEMO_DEVICE_ID, online: false, battery: null, wifi_rssi: null, last_seen_at: null },
      active_incident_id: null,
    });
  });

  it("shows online, battery and the active incident", async () => {
    await repo.updateDeviceStatus(DEMO_DEVICE_ID, { last_seen_at: new Date(now.getTime() - 60_000), battery: 78 });
    const active = await createIncident({ status: "escalating" });
    const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/status` });
    expect(response.json()).toMatchObject({
      device: { online: true, battery: 78 },
      active_incident_id: active.id,
    });
  });

  it("answers 404 for an unknown person", async () => {
    const response = await app.inject({ method: "GET", url: "/api/persons/nobody/status" });
    expect(response.statusCode).toBe(404);
  });
});

describe("incident reads", () => {
  beforeEach(() => make());

  it("lists incidents newest first, as valid views", async () => {
    await createIncident({ opened_at: new Date("2026-11-19T10:00:00Z"), status: "resolved" });
    const open = await createIncident({ opened_at: new Date("2026-11-19T11:00:00Z"), status: "escalating" });
    const all = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents` });
    expect(all.statusCode).toBe(200);
    const body = all.json();
    expect(body.incidents).toHaveLength(2);
    expect(body.incidents[0].id).toBe(open.id);
    for (const view of body.incidents) expect(incidentViewSchema.safeParse(view).success).toBe(true);

    const onlyOpen = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents?status=open` });
    expect(onlyOpen.json().incidents).toHaveLength(1);
    const limited = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents?limit=1` });
    expect(limited.json().incidents).toHaveLength(1);
  });

  it("rejects a bad query", async () => {
    const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents?limit=0` });
    expect(response.statusCode).toBe(400);
  });

  it("returns one incident with the clip as a URL, and 404 for an unknown id", async () => {
    const incident = await createIncident({
      clip: { clip_id: "clp_1", seconds: 30, received_at: now },
      timeline: [{ at: now, kind: "detected", actor: "device" }],
    });
    const response = await app.inject({ method: "GET", url: `/api/incidents/${incident.id}` });
    expect(response.statusCode).toBe(200);
    const view = response.json();
    expect(incidentViewSchema.safeParse(view).success).toBe(true);
    expect(view.clip).toMatchObject({ clip_id: "clp_1", url: "/api/clips/clp_1/audio.wav" });
    expect(view).not.toHaveProperty("key");
    expect(view).not.toHaveProperty("version");
    expect((await app.inject({ method: "GET", url: "/api/incidents/nope" })).statusCode).toBe(404);
  });
});

describe("caregiver actions over REST", () => {
  beforeEach(() => make());

  const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as object });

  it("ack then resolve", async () => {
    const incident = await createIncident({ status: "escalating" });
    const ack = await post(`/api/incidents/${incident.id}/ack`, { caregiver_id: "cg_maria" });
    expect(ack.statusCode).toBe(200);
    expect(ack.json().status).toBe("acknowledged");
    const resolve = await post(`/api/incidents/${incident.id}/resolve`, {
      caregiver_id: "cg_maria",
      resolution: "ok_confirmed",
      note: "Ele escorregou, está bem",
    });
    expect(resolve.statusCode).toBe(200);
    expect(resolve.json()).toMatchObject({ status: "resolved", resolution: "ok_confirmed", resolved_by: "cg_maria" });
  });

  it("false-alarm resolves with false_alarm", async () => {
    const incident = await createIncident({ status: "escalating" });
    const response = await post(`/api/incidents/${incident.id}/false-alarm`, { caregiver_id: "cg_pedro" });
    expect(response.json()).toMatchObject({ status: "resolved", resolution: "false_alarm" });
  });

  it("answers 409 for a transition that does not make sense", async () => {
    const incident = await createIncident({ status: "dismissed" });
    const response = await post(`/api/incidents/${incident.id}/resolve`, {
      caregiver_id: "cg_maria",
      resolution: "false_alarm",
    });
    expect(response.statusCode).toBe(409);
    expect((await repo.getIncident(incident.id))?.status).toBe("dismissed");
  });

  it("answers 404, and 400 for a bad body or an unknown caregiver", async () => {
    expect((await post("/api/incidents/nope/ack", { caregiver_id: "cg_maria" })).statusCode).toBe(404);
    const incident = await createIncident({ status: "escalating" });
    expect((await post(`/api/incidents/${incident.id}/ack`, {})).statusCode).toBe(400);
    expect((await post(`/api/incidents/${incident.id}/resolve`, { caregiver_id: "cg_maria", resolution: "weird" })).statusCode).toBe(400);
    expect((await post(`/api/incidents/${incident.id}/ack`, { caregiver_id: "ghost" })).statusCode).toBe(400);
    expect((await repo.getIncident(incident.id))?.status).toBe("escalating");
  });
});

describe("demo token", () => {
  beforeEach(() => make({ demoToken: "demo-secret-123" }));

  it("refuses requests without the right token", async () => {
    const url = `/api/persons/${DEMO_PERSON_ID}/incidents`;
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url, headers: { authorization: "Bearer wrong-secret-000" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url, headers: { authorization: "Bearer demo-secret-123" } })).statusCode).toBe(200);
  });

  it("protects the actions too", async () => {
    const incident = await createIncident({ status: "escalating" });
    const response = await app.inject({ method: "POST", url: `/api/incidents/${incident.id}/ack`, payload: { caregiver_id: "cg_maria" } });
    expect(response.statusCode).toBe(401);
  });
});
