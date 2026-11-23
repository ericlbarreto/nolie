import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { runDueActions } from "../../src/voice/engine.js";
import { demoPharmacies, demoPrices, type Notifier } from "../../src/voice/providers.js";
import { RUN, settle, suite } from "./harness.js";

/** A caregiver checks a held message from the panel, as they would from the WhatsApp link. */
let mongod: MongoMemoryServer | undefined;
beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });

const PERSON = DEMO_PERSON_ID;

async function boot() {
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository);
  let clock = new Date("2026-11-15T17:00:00Z");
  const sent: Array<{ to: string; text: string }> = [];
  const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true, id: "t" }; } };
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10" } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, webOrigin: "http://localhost:5173",
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { notifier, prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined } },
  });
  const voice = app.voice!;
  const say = async (text: string) => (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: PERSON, text } })).json();
  const get = async (url: string) => (await app.inject({ method: "GET", url })).json();
  const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as object });
  const detail = (id: string) => get(`/api/persons/${PERSON}/messages/${id}`);
  return { app, voice, sent, say, get, post, detail, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); } };
}

const base = `/api/persons/${PERSON}/messages`;

suite("conferir um recado retido pelo painel", () => {
  it("a held simple message is confirmed from the panel and its actions run", async () => {
    const { app, voice, say, post, detail } = await boot();
    const r = await say("Minha consulta é na quinta."); // a date without an hour: held, and not a medication event
    const id = r.events[0].id;
    expect((await detail(id)).confirmation).toEqual({ kind: "simple", suggested: null, medication_options: [] });
    const ok = await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true });
    await settle(voice.store);
    const after = await detail(id);
    expect(after.status).not.toBe("waiting");
    expect(after.confirmation).toBeNull();
    await app.close();
  });

  it("medication confirmation needs a medication", async () => {
    const { app, voice, say, post, detail, get, adv } = await boot();
    const r = await say("Faltou o remédio.");
    const id = r.events[0].id;
    const c = (await detail(id)).confirmation;
    expect(c.kind).toBe("medication");
    expect(c.medication_options.length).toBeGreaterThan(0);
    expect(c.medication_options[0]).toEqual({ id: expect.any(String), name: expect.any(String), dose: expect.anything() });
    const refused = await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria" });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ error: "medication_required" });
    expect((await detail(id)).status).toBe("waiting"); // nothing ran

    const ok = await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria", medication_name: "Losartana", medication_dose: "50 mg" });
    expect(ok.statusCode).toBe(200);
    await settle(voice.store);
    adv(11); await runDueActions(voice.deps);
    const d = await detail(id);
    expect(d.understood.medication).toMatchObject({ name: "Losartana", dose: "50 mg" });
    expect(d.task_id).toEqual(expect.any(String));
    const tasks = await get(`/api/persons/${PERSON}/tasks`);
    expect(tasks.items.map((t: any) => t.id)).toContain(d.task_id);
    await app.close();
  });

  it("a medication from the registry can be chosen by id", async () => {
    const { app, voice, say, post, detail } = await boot();
    const id = (await say("Faltou o remédio.")).events[0].id;
    const opt = (await detail(id)).confirmation.medication_options[0];
    expect((await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria", medication_id: opt.id })).statusCode).toBe(200);
    await settle(voice.store);
    expect((await detail(id)).understood.medication).toMatchObject({ name: opt.name });
    await app.close();
  });

  it("reject cancels the held actions", async () => {
    const { app, say, post, detail } = await boot();
    const id = (await say("Faltou o remédio.")).events[0].id;
    const r = await post(`${base}/${id}/reject`, { caregiver_id: "cg_pedro" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true });
    const d = await detail(id);
    expect(d.status).toBe("rejected");
    expect(d.plan.steps.every((s: any) => s.status === "cancelled" || s.kind === "checker_request")).toBe(true);
    await app.close();
  });

  it("errors", async () => {
    const { app, say, post } = await boot();
    const id = (await say("Minha consulta é na quinta.")).events[0].id;
    expect((await post(`${base}/ev_nope/confirm`, { caregiver_id: "cg_maria" })).json()).toEqual({ error: "message_not_found" });
    expect((await post(`${base}/ev_nope/reject`, { caregiver_id: "cg_maria" })).statusCode).toBe(404);
    expect((await post(`${base}/${id}/confirm`, { caregiver_id: "cg_x" })).json()).toEqual({ error: "unknown_caregiver" });
    expect((await post(`${base}/${id}/confirm`, {})).statusCode).toBe(400);
    expect((await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria" })).statusCode).toBe(200);
    expect((await post(`${base}/${id}/confirm`, { caregiver_id: "cg_pedro" })).json()).toEqual({ error: "not_waiting" });
    expect((await post(`${base}/${id}/reject`, { caregiver_id: "cg_pedro" })).statusCode).toBe(409);
    await app.close();
  });

  it("the WhatsApp link still works", async () => {
    const { app, voice, sent, say, detail, adv } = await boot();
    const id = (await say("Faltou o remédio.")).events[0].id;
    await runDueActions(voice.deps); // the question goes to the checkers
    const token = sent[0]!.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;
    expect((await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/medication`, payload: {} })).statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/medication`, payload: { name: "Losartana", dose: "50 mg" } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true, medication: "Losartana", dose: "50 mg" });
    await settle(voice.store); adv(11);
    expect((await detail(id)).confirmation).toBeNull();
    await app.close();
  });
});
