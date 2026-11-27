import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAgentStore, type AgentStore } from "../../src/agent/store.js";
import { createMemoryAgentStore } from "./memory-store.js";
import { RUN, suite } from "../voice/harness.js";

// The MongoDB driver comes through mongoose, like the voice store (it is not a direct dependency of the API).
const MongoClient = mongoose.mongo.MongoClient;
type MongoClient = mongoose.mongo.MongoClient;

let mongod: MongoMemoryServer | undefined;
let client: MongoClient | undefined;
beforeAll(async () => {
  if (!RUN) return;
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } });
  client = await MongoClient.connect(mongod.getUri());
}, 180_000);
afterAll(async () => { await client?.close(); await mongod?.stop(); });

suite("agent store", () => {
  it("claims an inbound message id once", async () => {
    const store = await createAgentStore(client!.db("t_inbound"));
    const now = new Date("2026-11-27T12:00:00Z");
    expect(await store.claimInbound("wamid.1", now)).toBe(true);
    expect(await store.claimInbound("wamid.1", now)).toBe(false);
    expect(await store.claimInbound("wamid.2", now)).toBe(true);
  });
  it("answers an unknown sender once per window", async () => {
    const store = await createAgentStore(client!.db("t_unknown"));
    const t0 = new Date("2026-11-27T12:00:00Z");
    expect(await store.claimUnknownReply("558988161225", t0, 3600_000)).toBe(true);
    expect(await store.claimUnknownReply("558988161225", new Date(t0.getTime() + 60_000), 3600_000)).toBe(false);
    expect(await store.claimUnknownReply("558988161225", new Date(t0.getTime() + 3601_000), 3600_000)).toBe(true);
  });
  it("remembers the last inbound message per caregiver", async () => {
    const store = await createAgentStore(client!.db("t_window"));
    expect(await store.lastInbound("cg_maria")).toBeUndefined();
    await store.touchWindow("cg_maria", new Date("2026-11-27T12:00:00Z"));
    await store.touchWindow("cg_maria", new Date("2026-11-27T13:00:00Z"));
    expect((await store.lastInbound("cg_maria"))?.toISOString()).toBe("2026-11-27T13:00:00.000Z");
  });
  it("claims a nudge once and counts the day", async () => {
    const store = await createAgentStore(client!.db("t_nudge"));
    const base = { caregiverId: "cg_maria", personId: "p1", kind: "recurring", day: "2026-11-27", at: new Date("2026-11-27T12:00:00Z") };
    expect(await store.claimNudge({ ...base, id: "cg_maria|recurring|a" })).toBe(true);
    expect(await store.claimNudge({ ...base, id: "cg_maria|recurring|a" })).toBe(false);
    expect(await store.claimNudge({ ...base, id: "cg_maria|recurring|b" })).toBe(true);
    expect(await store.claimNudge({ ...base, id: "cg_pedro|recurring|a", caregiverId: "cg_pedro" })).toBe(true);
    expect(await store.countNudgesToday("cg_maria", "2026-11-27")).toBe(2);
    expect(await store.countNudgesToday("cg_maria", "2026-11-28")).toBe(0);
    await store.recordNudge("cg_maria|recurring|a", { text: "t", channels: ["feed"], results: { feed: "ok" } });
  });
  it("keeps preferences with defaults and partial updates", async () => {
    const store = await createAgentStore(client!.db("t_prefs"));
    expect(await store.getPrefs("cg_maria")).toEqual({ feed: true, whatsapp: false });
    expect(await store.setPrefs("cg_maria", { whatsapp: true })).toEqual({ feed: true, whatsapp: true });
    expect(await store.setPrefs("cg_maria", { feed: false })).toEqual({ feed: false, whatsapp: true });
    expect(await store.getPrefs("cg_maria")).toEqual({ feed: false, whatsapp: true });
  });
  it("keeps proposals: newest open one, expiry, one atomic take, same caregiver only", async () => {
    const store = await createAgentStore(client!.db("t_proposals"));
    const now = new Date("2026-11-27T12:00:00Z");
    const mk = (text: string, at: Date) => store.createProposal({ personId: "p1", caregiverId: "cg_maria", kind: "create_task", payload: { text }, label: `criar a tarefa “${text}”`, createdAt: at, expiresAt: new Date(at.getTime() + 30 * 60_000) });
    const a = await mk("a", now);
    expect(a.id).toMatch(/^prop_[0-9a-f]{10}$/);
    expect(a.status).toBe("open");
    const b = await mk("b", new Date(now.getTime() + 1000));
    expect((await store.openProposalFor("cg_maria", new Date(now.getTime() + 2000)))?.id).toBe(b.id);
    expect(await store.openProposalFor("cg_pedro", now)).toBeUndefined();
    expect(await store.openProposalFor("cg_maria", new Date(now.getTime() + 31 * 60_000 + 1000))).toBeUndefined();
    expect((await store.getProposal(a.id))?.payload).toEqual({ text: "a" });
    expect(await store.getProposal("prop_nope")).toBeUndefined();
    expect(await store.takeProposal(a.id, "cg_pedro", "done", now)).toBeUndefined();
    expect((await store.takeProposal(a.id, "cg_maria", "done", now))?.status).toBe("done");
    expect(await store.takeProposal(a.id, "cg_maria", "done", now)).toBeUndefined();
    expect(await store.takeProposal(b.id, "cg_maria", "cancelled", new Date(now.getTime() + 31 * 60_000 + 1000))).toBeUndefined();
    expect((await store.takeProposal(b.id, "cg_maria", "cancelled", new Date(now.getTime() + 2000)))?.status).toBe("cancelled");
  });
});

/** The same contract for the Mongo store and the in-memory fake the other tests use. */
const NOW = new Date("2026-11-27T14:00:00Z");
async function clarificationContract(store: AgentStore) {
  const base = { eventId: "e1", personId: "p1", caregiverId: "cg_maria", options: [{ id: "m1", name: "Losartana", dose: "50 mg" }], quote: "Faltou o remédio", askedAt: new Date("2026-11-27T12:00:00Z") };
  expect(await store.openClarificationFor("cg_maria", NOW)).toBeUndefined();
  expect(await store.claimClarification(base)).toBe(true);
  expect(await store.claimClarification(base)).toBe(false);
  expect(await store.claimClarification({ ...base, caregiverId: "cg_pedro" })).toBe(true);
  expect(await store.openClarificationFor("cg_maria", NOW)).toEqual({ ...base, status: "open", awaitingName: false });
  expect(await store.openClarificationFor("cg_ana", NOW)).toBeUndefined();
  await store.claimClarification({ ...base, eventId: "e2", quote: "Esqueci", askedAt: new Date("2026-11-27T13:00:00Z") });
  expect((await store.openClarificationFor("cg_maria", NOW))?.eventId).toBe("e2");
  await store.updateClarification("e2", "cg_maria", { awaitingName: true });
  expect((await store.openClarificationFor("cg_maria", NOW))?.awaitingName).toBe(true);
  await store.updateClarification("e2", "cg_maria", { status: "answered" });
  expect((await store.openClarificationFor("cg_maria", NOW))?.eventId).toBe("e1");
  await store.updateClarification("e1", "cg_maria", { status: "skipped" });
  expect(await store.openClarificationFor("cg_maria", NOW)).toBeUndefined();
  expect((await store.openClarificationFor("cg_pedro", NOW))?.eventId).toBe("e1");
  // Older than 24 h: no longer open.
  expect((await store.openClarificationFor("cg_pedro", new Date("2026-11-28T12:00:01Z")))).toBeUndefined();
  expect((await store.openClarificationFor("cg_pedro", new Date("2026-11-28T11:59:00Z")))?.eventId).toBe("e1");
}

describe("clarifications", () => {
  it("in memory", async () => { await clarificationContract(createMemoryAgentStore()); });
});

suite("agent store clarifications", () => {
  it("in Mongo", async () => { await clarificationContract(await createAgentStore(client!.db("t_clarify"))); });
});

/** The same contract for the Mongo store and the in-memory fake. */
async function consultationContract(store: AgentStore) {
  const a = await store.saveConsultation({ personId: "p1", caregiverId: "cg_maria", transcript: "Primeira", at: new Date("2026-11-20T12:00:00Z") });
  const b = await store.saveConsultation({ personId: "p1", caregiverId: "cg_maria", transcript: "Segunda", at: new Date("2026-11-22T12:00:00Z") });
  await store.saveConsultation({ personId: "p2", caregiverId: "cg_x", transcript: "De outra pessoa", at: new Date("2026-11-22T12:00:00Z") });
  expect(a.id).toMatch(/^cons_/);
  expect(await store.consultationsSince("p1", "2026-11-01T00:00:00Z")).toEqual([
    { id: a.id, at: "2026-11-20T12:00:00.000Z", appointmentTitle: null, transcript: "Primeira" },
    { id: b.id, at: "2026-11-22T12:00:00.000Z", appointmentTitle: null, transcript: "Segunda" },
  ]);
  expect((await store.consultationsSince("p1", "2026-11-21T00:00:00Z")).map((n) => n.id)).toEqual([b.id]);
  expect(await store.deleteConsultation("p2", a.id)).toBe(false); // not theirs
  expect(await store.deleteConsultation("p1", a.id)).toBe(true);
  expect(await store.deleteConsultation("p1", a.id)).toBe(false);
  expect((await store.consultationsSince("p1", "2026-11-01T00:00:00Z")).map((n) => n.id)).toEqual([b.id]);
}

describe("consultations", () => {
  it("in memory", async () => { await consultationContract(createMemoryAgentStore()); });
});

suite("agent store consultations", () => {
  it("in Mongo", async () => { await consultationContract(await createAgentStore(client!.db("t_consult"))); });
});
