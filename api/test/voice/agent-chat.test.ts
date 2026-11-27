import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import type { Complete, CompleteRequest, CompleteResponse } from "../../src/agent/loop.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { demoPharmacies, demoPrices } from "../../src/voice/providers.js";
import { RUN, suite } from "./harness.js";

/** The family chat answers through the agent core: tools, history, charts and the safety filter. */
let mongod: MongoMemoryServer | undefined;
beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });

const PERSON = DEMO_PERSON_ID;
const base = `/api/persons/${PERSON}/agent/conversations`;
const text = (t: string): CompleteResponse => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const use = (name: string, input: unknown): CompleteResponse => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_1", name, input }] });

async function boot(...steps: (CompleteResponse | Error)[]) {
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository);
  const clock = new Date("2026-11-15T17:00:00Z");
  const requests: CompleteRequest[] = [];
  let call = 0;
  const complete: Complete = async (req) => {
    requests.push(structuredClone(req));
    const s = steps[call++];
    if (!s) throw new Error("script exhausted");
    if (s instanceof Error) throw s;
    return s;
  };
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10" } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, webOrigin: "http://localhost:5173",
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined, complete } },
  });
  const say = async (t: string) => (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: PERSON, text: t } })).json();
  const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as object });
  return { app, say, post, requests };
}

suite("o agente da família (núcleo com ferramentas)", () => {
  it("answers a chart question with a tool call: paragraphs and a chart block are stored and returned", async () => {
    const { app, say, post, requests } = await boot(use("show_chart", { topic: "joelho", days: 7 }), text("Ele falou de dor no joelho 2 vezes.\n\nO gráfico mostra os dias."));
    await say("Tô com dor no joelho");
    await say("A dor no joelho voltou");
    const r = await post(base, { caregiver_id: "cg_maria", text: "Faz um gráfico da dor no joelho" });
    expect(r.statusCode).toBe(200);
    const agent = r.json().messages[1];
    expect(agent.paragraphs).toEqual(["Ele falou de dor no joelho 2 vezes.", "O gráfico mostra os dias."]);
    expect(agent.blocks).toHaveLength(1);
    expect(agent.blocks[0]).toMatchObject({ type: "chart", kind: "bars", unit: "vezes" });
    expect(agent.blocks[0].points.reduce((n: number, p: { value: number }) => n + p.value, 0)).toBe(2);
    expect(requests[0]!.tools.map((t) => t.name)).toContain("show_chart");
    const again = (await app.inject({ method: "GET", url: `${base}/${r.json().id}` })).json();
    expect(again.messages[1].blocks[0].type).toBe("chart");
    await app.close();
  });

  it("sends the first turn to the model on the second question", async () => {
    const { app, post, requests } = await boot(text("Primeira resposta."), text("Segunda resposta."));
    const a = (await post(base, { caregiver_id: "cg_maria", text: "Como foi a semana?" })).json();
    await post(`${base}/${a.id}/messages`, { caregiver_id: "cg_maria", text: "E o remédio?" });
    expect(requests[1]!.messages).toEqual([
      { role: "user", content: "Como foi a semana?" },
      { role: "assistant", content: "Primeira resposta." },
      { role: "user", content: "E o remédio?" },
    ]);
    await app.close();
  });

  it("keeps the title of the 'Novidades do agente' feed when the caregiver replies", async () => {
    const { app, post } = await boot(text("Resposta."));
    const at = "2026-11-15T16:00:00.000Z";
    await mongoose.connection.db!.collection("voice_conversations").insertOne({ _id: "conv_feed" as never, elder_id: PERSON, caregiver_id: "cg_maria", title: "Novidades do agente", created_at: at, updated_at: at, messages: [{ id: "m0", from: "agent", at, paragraphs: ["Ele falou da barriga 3 vezes."] }] });
    const r = (await post(`${base}/conv_feed/messages`, { caregiver_id: "cg_maria", text: "Quantas vezes ele falou da barriga?" })).json();
    expect(r, JSON.stringify(r)).toHaveProperty("title");
    expect(r.title).toBe("Novidades do agente");
    expect(r.messages).toHaveLength(3);
    await app.close();
  });

  it("falls back to the rules answer when the model fails, and when it gives advice", async () => {
    const { app, post } = await boot(new Error("llm_http_529"), text("Tome 500 mg de paracetamol."));
    const a = (await post(base, { caregiver_id: "cg_maria", text: "Tem alguma pendência?" })).json();
    expect(a.messages[1].paragraphs.length).toBeGreaterThanOrEqual(1);
    expect(a.messages[1].blocks).toBeUndefined();
    const b = (await post(`${base}/${a.id}/messages`, { caregiver_id: "cg_maria", text: "Tem alguma pendência?" })).json();
    expect(JSON.stringify(b.messages[3].paragraphs)).not.toContain("500 mg");
    await app.close();
  });
});
