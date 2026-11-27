import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { metaSignature } from "../../src/alerts/escalation/providers/signatures.js";
import type { Complete, CompleteRequest } from "../../src/agent/loop.js";
import type { WhatsAppGateway } from "../../src/agent/channels/whatsapp/gateway.js";
import { loadConfig } from "../../src/config.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { demoPharmacies, demoPrices } from "../../src/voice/providers.js";
import { RUN, suite } from "./harness.js";

/** A WhatsApp text, through the signed webhook, is answered by the agent and stored like a chat turn. */
let mongod: MongoMemoryServer | undefined;
beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });

const MARIA = "+5589988161225";
const ANSWER = "Seu José dormiu bem esta semana.";

function fakeGateway(failFirst = false) {
  let calls = 0;
  const texts: { to: string; text: string }[] = [];
  const gateway: WhatsAppGateway = {
    async sendText(to, text) { if (failFirst && calls++ === 0) throw new Error("gateway down"); texts.push({ to, text }); return { ok: true, id: `wamid.${texts.length}` }; },
    async sendTemplate() { return { ok: true, id: "t" }; },
    async downloadMedia() { return { ok: false, error: "none" }; },
    sent: () => texts.length,
  };
  return { gateway, texts };
}

async function boot(o: { failFirst?: boolean } = {}) {
  const logs: string[] = [];
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository, { maria: MARIA });
  const clock = new Date("2026-11-15T17:00:00Z");
  const requests: CompleteRequest[] = [];
  let turn = 0;
  const complete: Complete = async (req) => {
    requests.push(structuredClone(req));
    // The first call is the slowest: only the serialization keeps the replies in order.
    const n = ++turn;
    if (n === 1) await new Promise((r) => setTimeout(r, 150));
    return { stop_reason: "end_turn", content: [{ type: "text", text: n === 1 ? ANSWER : "Segunda resposta." }] };
  };
  const { gateway, texts } = fakeGateway(o.failFirst);
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10" } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, webOrigin: "http://localhost:5173",
    webhooks: { whatsapp: { appSecret: "s", verifyToken: "verify-123" } },
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: DEMO_PERSON_ID, log: (m) => logs.push(m), overrides: { prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined, complete, gateway } },
  });
  const deliver = (payload: unknown, signature?: string) => {
    const raw = JSON.stringify(payload);
    return app.inject({
      method: "POST", url: "/api/webhooks/whatsapp", payload: raw,
      headers: { "content-type": "application/json", "x-hub-signature-256": signature ?? metaSignature("s", raw) },
    });
  };
  return { app, texts, deliver, requests, logs };
}

const payload = (id: string, body: string) => ({
  entry: [{ changes: [{ value: { messages: [{ id, from: "5589988161225", timestamp: "1763226000", type: "text", text: { body } }] } }] }],
});
const settle = async (texts: unknown[], n: number) => {
  for (let i = 0; i < 40 && texts.length < n; i++) await new Promise((r) => setTimeout(r, 50));
};

suite("WhatsApp: o webhook assinado chega ao agente", () => {
  it("answers 200 at once, replies on WhatsApp, stores the turn and ignores a repeated delivery", async () => {
    const { app, texts, deliver } = await boot();
    const body = payload("wamid.A1", "Como foi a semana?");
    const first = await deliver(body);
    expect(first.statusCode).toBe(200);
    await settle(texts, 1);
    expect(texts).toHaveLength(1);
    expect(texts[0]!.to).toBe(MARIA);
    expect(texts[0]!.text).toContain(ANSWER);

    const list = (await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/agent/conversations` })).json();
    const mine = list.items.filter((c: { caregiver_id: string }) => c.caregiver_id === "cg_maria");
    expect(mine).toHaveLength(1);
    const full = (await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/agent/conversations/${mine[0].id}` })).json();
    expect(full.messages[0]).toMatchObject({ from: "user", text: "Como foi a semana?" });
    expect(full.messages[1].paragraphs).toEqual([ANSWER]);

    const again = await deliver(body);
    expect(again.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 400));
    expect(texts).toHaveLength(1);
    await app.close();
  });

  it("refuses a wrong signature with 403 and sends nothing", async () => {
    const { app, texts, deliver } = await boot();
    const res = await deliver(payload("wamid.B1", "Oi"), "sha256=00");
    expect(res.statusCode).toBe(403);
    await new Promise((r) => setTimeout(r, 400));
    expect(texts).toHaveLength(0);
    await app.close();
  });

  it("handles two simultaneous deliveries one after the other, the second with the first as history", async () => {
    const { app, texts, deliver, requests } = await boot();
    const [a, b] = await Promise.all([deliver(payload("wamid.C1", "Primeira pergunta")), deliver(payload("wamid.C2", "Segunda pergunta"))]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    await settle(texts, 2);
    expect(texts).toHaveLength(2);
    expect(texts[0]!.text).toContain(ANSWER);
    expect(texts[1]!.text).toContain("Segunda resposta.");
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1]!.messages)).toContain("Primeira pergunta");
    expect(JSON.stringify(requests[1]!.messages)).toContain(ANSWER);
    await app.close();
  });

  it("keeps answering after a delivery whose turn failed, and logs the failure", async () => {
    const { app, texts, deliver, logs } = await boot({ failFirst: true });
    expect((await deliver(payload("wamid.D1", "Vai falhar"))).statusCode).toBe(200);
    await settle(texts, 1); // the apology, since the first send threw
    expect(texts).toHaveLength(1);
    expect((await deliver(payload("wamid.D2", "E agora?"))).statusCode).toBe(200);
    await settle(texts, 2);
    expect(texts).toHaveLength(2);
    expect(texts[1]!.text).toContain("Segunda resposta.");
    expect(logs.some((l) => l.includes("whatsapp-router: Error"))).toBe(true);
    expect(logs.join("\n")).not.toContain("Vai falhar");
    await app.close();
  });
});
