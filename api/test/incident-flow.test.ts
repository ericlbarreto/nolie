import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { incidentViewSchema, liveMessageSchema, type IncidentView, type LiveMessage } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import { FakeWristband } from "../tools/fake-wristband.js";

let app: FastifyInstance;
let base: string;
let dashboard: WebSocket;
let live: LiveMessage[];
let wristband: FakeWristband;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

const updates = (): IncidentView[] =>
  live.flatMap((m) => (m.event.type === "incident_updated" ? [m.event.incident] : []));

async function incidents(): Promise<IncidentView[]> {
  const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents` });
  return response.json().incidents;
}

beforeEach(async () => {
  const repo = new InMemoryRepository();
  await seedDemoData(repo);
  app = await buildApp({ repository: repo });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  base = `127.0.0.1:${address.port}`;

  live = [];
  dashboard = new WebSocket(`ws://${base}/ws/dashboard`);
  dashboard.on("message", (data) => live.push(liveMessageSchema.parse(JSON.parse(data.toString()))));
  await new Promise<void>((resolve, reject) => {
    dashboard.once("open", () => resolve());
    dashboard.once("error", reject);
  });
  await sleep(30);

  wristband = new FakeWristband({ url: `ws://${base}/ws/device` });
  await wristband.connect();
});

afterEach(async () => {
  wristband.close();
  dashboard.close();
  await app.close();
});

describe("the fake wristband against the real server", () => {
  it("a fall that nobody cancels becomes an escalating incident with its clip", async () => {
    const { incidentRef } = await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(() => updates().at(-1)?.status === "escalating");

    const [incident] = await incidents();
    expect(incident).toBeDefined();
    expect(incidentViewSchema.safeParse(incident).success).toBe(true);
    expect(incident!.status).toBe("escalating");
    expect(incident!.sensor_trace).toMatchObject({
      thresholds_version: "v2",
      trigger: "free_fall_impact",
      impact_g: 8.9,
      free_fall_ms: 168,
      checked: { calm: true },
    });
    expect(incident!.timeline.map((t) => t.kind)).toEqual([
      "detected",
      "clip_attached",
      "checked",
      "alarm_started",
      "confirmed",
      "escalation_started",
    ]);
    expect(incident!.clip?.seconds).toBeCloseTo(1);

    const audio = await app.inject({ method: "GET", url: incident!.clip!.url });
    expect(audio.statusCode).toBe(200);
    expect(audio.rawPayload.length).toBe(44 + 32000);
    expect(incidentRef).toMatch(/-1$/);
  });

  it("a cancelled fall ends as cancelled and an active person is dismissed", async () => {
    await wristband.fall("cancelled");
    await wristband.fall("dismissed");
    await until(() => updates().some((u) => u.status === "dismissed"));
    const statuses = (await incidents()).map((i) => i.status).sort();
    expect(statuses).toEqual(["cancelled", "dismissed"]);
  });

  it("sos escalates at once", async () => {
    await wristband.sos();
    await until(() => updates().at(-1)?.status === "escalating");
    expect((await incidents())[0]).toMatchObject({ type: "sos", status: "escalating" });
  });

  it("a resend with the same id is counted once", async () => {
    const id = await wristband.send({ type: "fall_detected", impact_g: 8.9, trigger: "strong" });
    await wristband.send({ type: "fall_detected", impact_g: 8.9, trigger: "strong" }, id);
    await until(() => updates().length >= 1);
    await sleep(50);
    const list = await incidents();
    expect(list).toHaveLength(1);
    expect(list[0]!.timeline.map((t) => t.kind)).toEqual(["detected"]);
  });

  it("a heartbeat shows the wristband online with its battery", async () => {
    await wristband.heartbeat(64);
    await until(() => live.some((m) => m.event.type === "device_status"));
    const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/status` });
    expect(response.json().device).toMatchObject({ online: true, battery: 64 });
  });

  it("a caregiver resolves the incident over REST and the dashboard hears about it", async () => {
    await wristband.fall("confirmed");
    await until(() => updates().at(-1)?.status === "escalating");
    const [incident] = await incidents();

    const response = await app.inject({
      method: "POST",
      url: `/api/incidents/${incident!.id}/resolve`,
      payload: { caregiver_id: "cg_maria", resolution: "ok_confirmed", note: "Está bem" },
    });
    expect(response.statusCode).toBe(200);
    await until(() => updates().at(-1)?.status === "resolved");
    expect(updates().at(-1)).toMatchObject({ resolution: "ok_confirmed", resolved_by: "cg_maria" });
  });

  it("invalid events get an error and the connection stays usable", async () => {
    (wristband as unknown as { ws: WebSocket }).ws.send(JSON.stringify({ type: "fall_detected", device_id: "wristband-001" }));
    await until(() => wristband.errors.length > 0);
    await wristband.heartbeat();
    expect(wristband.errors).toEqual(["invalid event"]);
  });
});
