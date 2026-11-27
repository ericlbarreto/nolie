import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import type { Complete, CompleteResponse } from "../../src/agent/loop.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { demoPharmacies, demoPrices } from "../../src/voice/providers.js";
import { RUN, suite } from "./harness.js";

let mongod: MongoMemoryServer | undefined;
beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });

const PERSON = DEMO_PERSON_ID;
const chat = `/api/persons/${PERSON}/agent/conversations`;
const text = (t: string): CompleteResponse => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const use = (name: string, input: unknown): CompleteResponse => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_1", name, input }] });
const TASK = "Ligar para a farmácia";

async function boot() {
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository);
  const clock = new Date("2026-11-15T17:00:00Z");
  const steps: CompleteResponse[] = [use("propose_create_task", { text: TASK }), text("Posso criar a tarefa. Aguardo a sua confirmação.")];
  let call = 0;
  const complete: Complete = async () => steps[call++] ?? text("ok");
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10" } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, webOrigin: "http://localhost:5173",
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined, complete } },
  });
  const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as object });
  const propose = async () => {
    const r = await post(chat, { caregiver_id: "cg_maria", text: "Cria uma tarefa para ligar na farmácia" });
    const block = r.json().messages[1].blocks.find((b: { type: string }) => b.type === "confirm");
    return block.proposal_id as string;
  };
  const tasks = async () => ((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/tasks` })).json() as { items?: { text: string }[] | undefined } | { text: string }[]);
  const has = async () => JSON.stringify(await tasks()).includes(TASK);
  return { app, post, propose, has, steps };
}

suite("agent proposals over HTTP", () => {
  it("returns a confirm block, creates nothing until confirmed, and confirms once", async () => {
    const { app, post, propose, has } = await boot();
    const id = await propose();
    expect(id).toMatch(/^prop_/);
    expect(await has()).toBe(false);
    const url = `/api/persons/${PERSON}/agent/proposals/${id}`;
    const ok = await post(`${url}/confirm`, { caregiver_id: "cg_maria" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ ok: true, done: true });
    expect(await has()).toBe(true);
    expect((await post(`${url}/confirm`, { caregiver_id: "cg_maria" })).statusCode).toBe(409);
    expect((await post(`${url}/confirm`, { caregiver_id: "cg_maria" })).json().error).toBe("expired_or_taken");
    await app.close();
  });
  it("cancel creates nothing, and another caregiver cannot confirm", async () => {
    const { app, post, propose, has } = await boot();
    const id = await propose();
    const url = `/api/persons/${PERSON}/agent/proposals/${id}`;
    expect((await post(`${url}/confirm`, { caregiver_id: "cg_pedro" })).statusCode).toBe(409);
    const c = await post(`${url}/cancel`, { caregiver_id: "cg_maria" });
    expect(c.statusCode).toBe(200);
    expect(c.json()).toMatchObject({ ok: true, done: false });
    expect((await post(`${url}/confirm`, { caregiver_id: "cg_maria" })).statusCode).toBe(409);
    expect(await has()).toBe(false);
    expect((await post(`/api/persons/${PERSON}/agent/proposals/prop_nope/confirm`, { caregiver_id: "cg_maria" })).statusCode).toBe(404);
    await app.close();
  });
  it("refuses to claim a task another caregiver already owns, and leaves the owner as it was", async () => {
    const { app, post, propose, steps } = await boot();
    const id = await propose();
    await post(`/api/persons/${PERSON}/agent/proposals/${id}/confirm`, { caregiver_id: "cg_maria" });
    const list = (await app.inject({ method: "GET", url: `/api/persons/${PERSON}/tasks` })).json() as { items: { id: string; title: string }[] };
    const task = list.items.find((t) => t.title.includes(TASK))!;
    expect((await post(`/api/persons/${PERSON}/tasks/${task.id}/claim`, { caregiver_id: "cg_pedro" })).statusCode).toBe(200);
    steps.push(use("propose_claim_task", { task_id: task.id }), text("Aguardo a sua confirmação."));
    const r = await post(chat, { caregiver_id: "cg_maria", text: "Eu fico com a tarefa da farmácia" });
    const claim = r.json().messages[1].blocks.find((b: { type: string }) => b.type === "confirm").proposal_id as string;
    const res = await post(`/api/persons/${PERSON}/agent/proposals/${claim}/confirm`, { caregiver_id: "cg_maria" });
    expect(res.json()).toMatchObject({ error: "failed" });
    const after = (await app.inject({ method: "GET", url: `/api/persons/${PERSON}/tasks/${task.id}` })).json();
    expect(JSON.stringify(after)).toContain("cg_pedro");
    expect(JSON.stringify(after)).not.toContain("cg_maria");
    await app.close();
  });
});
