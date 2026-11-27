import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createAgentStore } from "../../src/agent/store.js";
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
});
