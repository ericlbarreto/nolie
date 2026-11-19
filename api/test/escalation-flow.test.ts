import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { liveMessageSchema, type IncidentView, type LiveMessage } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import { FakeWristband } from "../tools/fake-wristband.js";

let app: FastifyInstance;
let wristband: FakeWristband;
let dashboard: WebSocket;
let live: LiveMessage[];
let nowMs: number;
const t0 = new Date("2026-11-19T12:00:00.000Z").getTime();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

async function firstIncident(): Promise<IncidentView> {
  const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents` });
  return response.json().incidents[0];
}

async function setUp(options: { devEndpoints: boolean }): Promise<void> {
  const repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs), devEndpoints: options.devEndpoints });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");

  live = [];
  dashboard = new WebSocket(`ws://127.0.0.1:${address.port}/ws/dashboard`);
  dashboard.on("message", (data) => live.push(liveMessageSchema.parse(JSON.parse(data.toString()))));
  await new Promise<void>((resolve, reject) => {
    dashboard.once("open", () => resolve());
    dashboard.once("error", reject);
  });
  await sleep(30);

  wristband = new FakeWristband({ url: `ws://127.0.0.1:${address.port}/ws/device` });
  await wristband.connect();
}

afterEach(async () => {
  wristband.close();
  dashboard.close();
  await app.close();
});

describe("a fall nobody cancels, end to end", () => {
  beforeEach(() => setUp({ devEndpoints: true }));

  it("walks the chain: WhatsApp, then the call, then a caregiver answers", async () => {
    await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));

    await app.conductor.tick(); // step 1 is due at once
    let incident = await firstIncident();
    expect(incident.escalation!.steps.map((s) => s.status)).toEqual(["sent", "pending"]);
    expect(incident.timeline.some((t) => t.text === "WhatsApp para Maria (simulado)")).toBe(true);

    nowMs = t0 + 120_000;
    await app.conductor.tick(); // step 2 after the two minutes
    incident = await firstIncident();
    expect(incident.escalation!.steps.map((s) => s.status)).toEqual(["sent", "sent"]);

    const reply = await app.inject({
      method: "POST",
      url: `/api/dev/incidents/${incident.id}/simulate-reply`,
      payload: { caregiver_id: "cg_pedro" },
    });
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({ status: "acknowledged" });
    expect(reply.json().escalation.steps.map((s: { status: string }) => s.status)).toEqual(["sent", "answered"]);

    nowMs = t0 + 3_600_000;
    expect(await app.conductor.tick()).toBe(0); // nothing more happens
    expect((await firstIncident()).timeline.some((t) => t.kind === "samu_guidance")).toBe(false);
  });

  it("with nobody answering, the SAMU guidance appears at the end", async () => {
    await wristband.fall("confirmed");
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));
    await app.conductor.tick();
    nowMs = t0 + 120_000;
    await app.conductor.tick();
    nowMs = t0 + 360_000;
    await app.conductor.tick();
    const incident = await firstIncident();
    expect(incident.timeline.at(-1)).toMatchObject({ kind: "samu_guidance" });
    expect(incident.status).toBe("escalating"); // still open: only a person closes it
  });

  it("resolving over REST stops the chain", async () => {
    await wristband.fall("confirmed");
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));
    await app.conductor.tick();
    const incident = await firstIncident();
    const response = await app.inject({
      method: "POST",
      url: `/api/incidents/${incident.id}/resolve`,
      payload: { caregiver_id: "cg_maria", resolution: "ok_confirmed" },
    });
    expect(response.statusCode).toBe(200);
    nowMs = t0 + 600_000;
    expect(await app.conductor.tick()).toBe(0);
    expect((await firstIncident()).escalation!.steps.map((s) => s.status)).toEqual(["sent", "skipped"]);
  });

  it("every update the dashboard receives is a valid message", async () => {
    await wristband.fall("confirmed");
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));
    await app.conductor.tick();
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.escalation?.steps[0]?.status === "sent"));
    expect(live.length).toBeGreaterThan(3);
  });
});

describe("the development route", () => {
  it("does not exist unless it is turned on", async () => {
    await setUp({ devEndpoints: false });
    const response = await app.inject({
      method: "POST",
      url: "/api/dev/incidents/anything/simulate-reply",
      payload: { caregiver_id: "cg_maria" },
    });
    expect(response.statusCode).toBe(404);
  });

  it("answers 409 when that caregiver has not been told yet", async () => {
    await setUp({ devEndpoints: true });
    await wristband.fall("confirmed");
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));
    const incident = await firstIncident();
    const response = await app.inject({
      method: "POST",
      url: `/api/dev/incidents/${incident.id}/simulate-reply`,
      payload: { caregiver_id: "cg_maria" },
    });
    expect(response.statusCode).toBe(409);
  });
});
