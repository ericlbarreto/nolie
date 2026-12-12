import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { policyViewSchema } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";

let app: FastifyInstance;
let repo: InMemoryRepository;
let nowMs: number;
const url = `/api/persons/${DEMO_PERSON_ID}/escalation-policy`;

const put = (payload: unknown) => app.inject({ method: "PUT", url, payload: payload as object });

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = new Date("2026-11-21T15:00:00.000Z").getTime();
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs) });
});

describe("reading the policy", () => {
  it("shows the steps with the caregivers' names", async () => {
    const response = await app.inject({ method: "GET", url });
    expect(response.statusCode).toBe(200);
    const body = policyViewSchema.parse(response.json());
    expect(body.steps.map((s) => [s.order, s.caregiver_name, s.channel, s.wait_s])).toEqual([
      [1, "Maria", "whatsapp_message", 120],
      [2, "Pedro", "phone_call", 120],
    ]);
    expect(body).toMatchObject({ failure_retry_s: 10, samu_guidance_after_s: 120 });
  });

  it("serves at most 5 s to answer, also for a policy stored with 20 s before the demo change", async () => {
    await repo.upsertPolicy({ ...(await repo.getPolicy(DEMO_PERSON_ID))!, triage_wait_s: 20 });
    expect((await app.inject({ method: "GET", url })).json().triage_wait_s).toBe(5);
  });

  it("answers 404 when there is no policy, or no person", async () => {
    await repo.upsertPerson({ person_id: "p2", display_name: "Outra pessoa" });
    expect((await app.inject({ method: "GET", url: "/api/persons/p2/escalation-policy" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/persons/nobody/escalation-policy" })).statusCode).toBe(404);
  });
});

describe("changing the policy", () => {
  it("replaces the steps, numbers them in order and keeps the other settings", async () => {
    const response = await put({
      steps: [
        { caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 60 },
        { caregiver_id: DEMO_CAREGIVERS.ana, channel: "whatsapp_message", wait_s: 90 },
      ],
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().steps.map((s: { order: number; caregiver_name: string; wait_s: number }) => [s.order, s.caregiver_name, s.wait_s])).toEqual([
      [1, "Pedro", 60],
      [2, "Ana", 90],
    ]);
    expect(response.json()).toMatchObject({ triage_wait_s: 5, failure_retry_s: 10, samu_guidance_after_s: 120 });
  });

  it("changes the retry and SAMU delays when asked", async () => {
    const one = { caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 60 };
    const response = await put({ steps: [one], failure_retry_s: 20, samu_guidance_after_s: 60 });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ failure_retry_s: 20, samu_guidance_after_s: 60 });
    expect(response.json().steps).toHaveLength(1);
  });

  it("refuses a caregiver who is not a member of this person", async () => {
    const response = await put({ steps: [{ caregiver_id: "cg_stranger", channel: "whatsapp_message", wait_s: 60 }] });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "not_a_member", caregiver_id: "cg_stranger" });
  });

  it("refuses a channel the caregiver did not agree to", async () => {
    const response = await put({ steps: [{ caregiver_id: DEMO_CAREGIVERS.ana, channel: "phone_call", wait_s: 60 }] });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "channel_not_allowed", caregiver_id: DEMO_CAREGIVERS.ana, channel: "phone_call" });
  });

  it("refuses an invalid body: too many steps, a wait that is too short, an unknown channel", async () => {
    const before = await repo.getPolicy(DEMO_PERSON_ID);
    const step = { caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 60 };
    expect((await put({ steps: Array(7).fill(step) })).statusCode).toBe(400);
    expect((await put({ steps: [{ ...step, wait_s: -1 }] })).statusCode).toBe(400);
    expect((await put({ steps: [{ ...step, wait_s: 901 }] })).statusCode).toBe(400);
    expect((await put({ steps: [{ ...step, channel: "carrier_pigeon" }] })).statusCode).toBe(400);
    expect((await put({ steps: [{ ...step, caregiver_id: "cg_stranger" }] })).statusCode).toBe(400);
    expect((await put({})).statusCode).toBe(400);
    expect((await put({ steps: [] })).statusCode).toBe(400); // an empty policy would switch every alert off
    expect((await app.inject({ method: "PUT", url: "/api/persons/nobody/escalation-policy", payload: { steps: [] } })).statusCode).toBe(404);
    const after = await repo.getPolicy(DEMO_PERSON_ID);
    expect(after).toEqual(before);
  });

  it("applies to the next incident, and does not touch one that is already escalating", async () => {
    const send = (event: Parameters<typeof app.incidents.handleDeviceEvent>[0]) => app.incidents.handleDeviceEvent(event);
    await send({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 });
    await send({ type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true });
    await send({ type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 });
    await put({ steps: [{ caregiver_id: DEMO_CAREGIVERS.ana, channel: "whatsapp_message", wait_s: 30 }] });
    const [first] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(first!.escalation!.steps.map((s) => s.caregiver_id)).toEqual([DEMO_CAREGIVERS.maria, DEMO_CAREGIVERS.pedro]);

    await app.inject({ method: "POST", url: `/api/incidents/${first!.id}/false-alarm`, payload: { caregiver_id: DEMO_CAREGIVERS.maria } });
    nowMs += 60_000;
    await send({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b2-1", impact_g: 8.9 });
    await send({ type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b2-3", incident_ref: "b2-1", impact_g: 8.9 });
    const [second] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(second!.escalation!.steps.map((s) => s.caregiver_id)).toEqual([DEMO_CAREGIVERS.ana]);
  });

  it("a phone_call step needs consent to automated calls", async () => {
    const pedro = (await repo.listMemberships(DEMO_PERSON_ID)).find((m) => m.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    await repo.upsertMembership({ ...pedro, accepts_ai_calls: false }); // the channel is listed, the consent is not
    const response = await put({ steps: [{ caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 60 }] });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "channel_not_allowed", caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call" });
  });

  it("a step skipped mid-escalation lets the next one run", async () => {
    const send = (event: Parameters<typeof app.incidents.handleDeviceEvent>[0]) => app.incidents.handleDeviceEvent(event);
    await send({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "s1-1", impact_g: 8.9 });
    await send({ type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "s1-3", incident_ref: "s1-1", impact_g: 8.9 });
    await app.conductor.tick(); // Maria's WhatsApp goes out at once
    // The family turns Pedro's calls off while the escalation runs (what PUT /family/:id writes).
    const pedro = (await repo.listMemberships(DEMO_PERSON_ID)).find((m) => m.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    await repo.upsertMembership({ ...pedro, channels: [], accepts_ai_calls: false });

    nowMs += 120_000;
    await app.conductor.tick();
    let [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(incident!.escalation!.steps.map((s) => s.status)).toEqual(["sent", "skipped"]);
    expect(incident!.timeline.some((t) => t.kind === "samu_guidance")).toBe(false);

    nowMs += 120_000; // samu_guidance_after_s after the skipped (last) step
    await app.conductor.tick();
    [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(incident!.timeline.some((t) => t.kind === "samu_guidance")).toBe(true);
  });

  it("needs the demo token when it is set", async () => {
    const protectedApp = await buildApp({ repository: repo, demoToken: "demo-secret-1" });
    expect((await protectedApp.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await protectedApp.inject({ method: "PUT", url, payload: { steps: [] } })).statusCode).toBe(401);
  });
});
