import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { metaSignature } from "../../src/alerts/escalation/providers/signatures.js";
import type { Complete } from "../../src/agent/loop.js";
import type { WhatsAppGateway } from "../../src/agent/channels/whatsapp/gateway.js";
import { loadConfig } from "../../src/config.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { demoPharmacies, demoPrices } from "../../src/voice/providers.js";
import { RUN, suite } from "./harness.js";

/** The proactive engine on the real stores: the feed, the preferences route, the WhatsApp policy of template versus text. */
let mongod: MongoMemoryServer | undefined;
beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });

const MARIA = "+5589988161225";
const TOKEN = "demo-token-123";
const FEED = "Novidades do agente";
const PAINS = ["Tô com dor na barriga", "A dor na barriga voltou", "Dor na barriga de novo"];
const prefsUrl = `/api/persons/${DEMO_PERSON_ID}/agent/preferences`;
const auth = { authorization: `Bearer ${TOKEN}` };

function fakeGateway() {
  const sent: { kind: "text" | "template"; to: string; text?: string; template?: string }[] = [];
  const gateway: WhatsAppGateway = {
    async sendText(to, text) { sent.push({ kind: "text", to, text }); return { ok: true, id: `wamid.${sent.length}` }; },
    async sendTemplate(to, template) { sent.push({ kind: "template", to, template }); return { ok: true, id: `wamid.${sent.length}` }; },
    async downloadMedia() { return { ok: false, error: "none" }; },
    sent: () => sent.length,
  };
  return { gateway, sent };
}

async function boot(o: { enabled?: boolean; demoToken?: string } = {}) {
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository, { maria: MARIA });
  const state = { clock: new Date("2026-11-23T15:00:00Z") };
  const complete: Complete = async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] });
  const { gateway, sent } = fakeGateway();
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10" } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => state.clock, webOrigin: "http://localhost:5173", demoToken: o.demoToken,
    webhooks: { whatsapp: { appSecret: "s", verifyToken: "verify-123" } },
    voice: {
      config: config.voice, db: mongoose.connection.db!, demoPersonId: DEMO_PERSON_ID,
      agent: { proactive: { enabled: o.enabled ?? true, quietStartHour: 22, quietEndHour: 7, maxPerDay: 3, everyS: 60 } },
      overrides: { prices: demoPrices(() => state.clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined, complete, gateway },
    },
  });
  const say = (text: string) => app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_PERSON_ID, text } });
  const feed = async () => {
    const list = (await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/agent/conversations`, headers: o.demoToken ? auth : {} })).json();
    const mine = list.items.filter((c: { caregiver_id: string; title: string }) => c.caregiver_id === "cg_maria" && c.title === FEED);
    if (!mine.length) return undefined;
    return (await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/agent/conversations/${mine[0].id}`, headers: o.demoToken ? auth : {} })).json();
  };
  const inbound = (id: string) => {
    const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id, from: "5589988161225", timestamp: "1763226000", type: "text", text: { body: "Oi" } }] } }] }] });
    return app.inject({ method: "POST", url: "/api/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature("s", raw) } });
  };
  return { app, state, sent, say, feed, inbound };
}

suite("agente proativo: motor, feed, preferencias e WhatsApp", () => {
  it("writes the recurrence to the feed once, and a second pass adds nothing", async () => {
    const { app, say, feed } = await boot();
    for (const t of PAINS) await say(t);
    expect(await feed()).toBeUndefined();
    const first = await app.voice!.proactive!.run();
    expect(first.delivered).toBeGreaterThan(0);
    const conv = await feed();
    expect(conv.messages).toHaveLength(1);
    expect(conv.messages[0].from).toBe("agent");
    expect(conv.messages[0].paragraphs[0]).toContain("dor (barriga)");
    await app.voice!.proactive!.run();
    expect((await feed()).messages).toHaveLength(1);
    await app.close();
  });

  it("preferences: PUT and GET agree, an unknown caregiver is 400, a bad body is 400, a missing token is 401", async () => {
    const { app } = await boot({ demoToken: TOKEN });
    const put = await app.inject({ method: "PUT", url: prefsUrl, headers: auth, payload: { caregiver_id: "cg_maria", whatsapp: true } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ feed: true, whatsapp: true });
    const get = await app.inject({ method: "GET", url: `${prefsUrl}?caregiver_id=cg_maria`, headers: auth });
    expect(get.json()).toEqual({ feed: true, whatsapp: true });
    expect((await app.inject({ method: "PUT", url: prefsUrl, headers: auth, payload: { caregiver_id: "cg_nobody", whatsapp: true } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PUT", url: prefsUrl, headers: auth, payload: { whatsapp: "yes" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `${prefsUrl}?caregiver_id=cg_maria` })).statusCode).toBe(401);
    expect((await app.inject({ method: "PUT", url: prefsUrl, payload: { caregiver_id: "cg_maria", whatsapp: true } })).statusCode).toBe(401);
    await app.close();
  });

  it("with WhatsApp on, a new nudge goes as a template without a window and as text inside one", async () => {
    const { app, state, sent, say, inbound } = await boot();
    await app.inject({ method: "PUT", url: prefsUrl, payload: { caregiver_id: "cg_maria", whatsapp: true } });
    for (const t of PAINS) await say(t);
    await app.voice!.proactive!.run();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: "template", to: MARIA });

    // A week later, new pains and a message from Maria in the last hours (the 24 h window is open).
    state.clock = new Date("2026-11-30T15:00:00Z");
    for (const t of PAINS) await say(t);
    expect((await inbound("wamid.W1")).statusCode).toBe(200);
    for (let i = 0; i < 40 && sent.length < 2; i++) await new Promise((r) => setTimeout(r, 50)); // the agent's reply
    const before = sent.length;
    await app.voice!.proactive!.run();
    const last = sent[before]!;
    expect(last).toMatchObject({ kind: "text", to: MARIA });
    expect(last.text).toContain("dor (barriga)");
    await app.close();
  });

  it("delivers nothing when the engine is off", async () => {
    const { app, sent, say, feed } = await boot({ enabled: false });
    await app.inject({ method: "PUT", url: prefsUrl, payload: { caregiver_id: "cg_maria", whatsapp: true } });
    for (const t of PAINS) await say(t);
    await app.voice!.proactive!.run();
    expect(sent).toHaveLength(0);
    expect(await feed()).toBeUndefined();
    await app.close();
  });
});
