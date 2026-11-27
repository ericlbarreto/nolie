import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { metaSignature } from "../../src/alerts/escalation/providers/signatures.js";
import { createAgentStore } from "../../src/agent/store.js";
import type { Complete, CompleteResponse } from "../../src/agent/loop.js";
import type { WhatsAppGateway } from "../../src/agent/channels/whatsapp/gateway.js";
import { loadConfig } from "../../src/config.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { demoPharmacies, demoPrices } from "../../src/voice/providers.js";
import { RUN, suite } from "./harness.js";

/** Answers, confirmations and consultations over the signed WhatsApp webhook, with the real stores. */
let mongod: MongoMemoryServer | undefined;
beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });

const MARIA = "+5589988161225";
const PERSON = DEMO_PERSON_ID;
const TASK = "Ligar para a farmácia";
const TRANSCRIPT = "O médico pediu para continuar o remédio da pressão e voltar em dois meses";
const text = (t: string): CompleteResponse => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const use = (name: string, input: unknown): CompleteResponse => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_1", name, input }] });

async function until(cond: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 100; i++) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function boot(script: CompleteResponse[] = []) {
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository, { maria: MARIA });
  const clock = new Date("2026-11-15T17:00:00Z");
  let calls = 0;
  const complete: Complete = async () => { const r = script[calls++]; return r ?? text("Resposta do agente."); };
  const sent: { kind: "text" | "template"; to: string; text: string }[] = [];
  const gateway: WhatsAppGateway = {
    async sendText(to, t) { sent.push({ kind: "text", to, text: t }); return { ok: true, id: `w.${sent.length}` }; },
    async sendTemplate(to, _name, _lang, params) { sent.push({ kind: "template", to, text: (params ?? []).join(" ") }); return { ok: true, id: `w.${sent.length}` }; },
    async downloadMedia() { return { ok: true, data: Buffer.from("audio"), mime: "audio/ogg" }; },
    sent: () => sent.length,
  };
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10" } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, webOrigin: "http://localhost:5173",
    webhooks: { whatsapp: { appSecret: "s", verifyToken: "verify-123" } },
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined, complete, gateway, transcribe: async () => TRANSCRIPT } },
  });
  let n = 0;
  const raw = (message: Record<string, unknown>) => ({ entry: [{ changes: [{ value: { messages: [{ id: `wamid.${++n}`, from: "5589988161225", timestamp: "1763226000", ...message }] } }] }] });
  const deliver = (payload: unknown) => {
    const body = JSON.stringify(payload);
    return app.inject({ method: "POST", url: "/api/webhooks/whatsapp", payload: body, headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature("s", body) } });
  };
  const say = async (t: string) => expect((await deliver(raw({ type: "text", text: { body: t } }))).statusCode).toBe(200);
  const voiceNote = async () => expect((await deliver(raw({ type: "audio", audio: { id: "media1", mime_type: "audio/ogg" } }))).statusCode).toBe(200);
  return { app, sent, say, voiceNote, calls: () => calls };
}

suite("WhatsApp: respostas, confirmações e consultas", () => {
  it("asks which medicine, and the answer '1' confirms the held message without the agent", async () => {
    const { app, sent, say, calls } = await boot();
    const voice = app.voice!;
    const heard = await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: PERSON, text: "Faltou o remédio." } });
    const id = heard.json().events[0].id as string;
    expect((await voice.store.getEvent(id))!.status).toBe("pending");
    await voice.clarify!.run();
    expect(sent).toHaveLength(0); // nobody turned WhatsApp on yet

    await (await createAgentStore(mongoose.connection.db!)).setPrefs("cg_maria", { whatsapp: true });
    expect((await voice.clarify!.run()).asked).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("Qual remédio é?");
    expect((await voice.clarify!.run()).asked).toBe(0); // asked only once

    await say("1");
    await until(async () => (await voice.store.getEvent(id))!.status === "confirmed", "the held message to be confirmed");
    await until(() => sent.length === 2, "the acknowledgement");
    expect(sent[1]!.text).toMatch(/^Anotei: .+ Vou seguir com o pedido\.$/);
    expect(calls()).toBe(0);
    await app.close();
  });

  it("confirms a proposed task with 'sim' once; the second 'sim' goes to the agent", async () => {
    const { app, sent, say, calls } = await boot([use("propose_create_task", { text: TASK }), text("Posso criar a tarefa. Aguardo a sua confirmação.")]);
    const has = async () => JSON.stringify((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/tasks` })).json()).includes(TASK);
    await say("Cria uma tarefa para ligar na farmácia");
    await until(() => sent.length === 1, "the proposal");
    expect(await has()).toBe(false);
    expect(calls()).toBe(2);

    await say("sim");
    await until(() => sent.length === 2, "the confirmation");
    expect(sent[1]!.text).toContain("Feito:");
    expect(await has()).toBe(true);
    expect(calls()).toBe(2);

    await say("sim");
    await until(() => sent.length === 3, "the agent's reply");
    expect(sent[2]!.text).toContain("Resposta do agente.");
    expect(calls()).toBe(3);
    await app.close();
  });

  it("saves the transcript of a consultation voice note and nothing else", async () => {
    const { app, sent, say, voiceNote, calls } = await boot();
    await say("consulta: com a Dra. Ana");
    await until(() => sent.length === 1, "the consent question");
    expect(sent[0]!.text).toContain("consentimento");
    await voiceNote();
    await until(() => sent.length === 2, "the confirmation");
    expect(sent[1]!.text).toBe("Guardei o que foi dito na consulta (14 palavras). Pergunte quando quiser, por exemplo: o que o médico disse?");
    const docs = await mongoose.connection.db!.collection("agent_consultations").find({}).toArray();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ person_id: PERSON, caregiver_id: "cg_maria", transcript: TRANSCRIPT, appointment_id: null });
    expect(JSON.stringify(docs[0])).not.toContain("audio/");
    expect(calls()).toBe(0);
    await app.close();
  });
});
