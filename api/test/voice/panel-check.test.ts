import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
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

async function boot(demoToken?: string) {
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository);
  let clock = new Date("2026-11-15T17:00:00Z");
  const sent: Array<{ to: string; text: string }> = [];
  const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true, id: "t" }; } };
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10" } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, demoToken, webOrigin: "http://localhost:5173",
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { notifier, prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined } },
  });
  const voice = app.voice!;
  const auth = demoToken ? { authorization: `Bearer ${demoToken}` } : {};
  const say = async (text: string) => (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", headers: auth, payload: { elder_id: PERSON, text } })).json();
  const get = async (url: string) => (await app.inject({ method: "GET", url, headers: auth })).json();
  const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, headers: auth, payload: payload as object });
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
    expect((await voice.store.getEvent(id))!.status).toBe("confirmed");
    const steps = (await voice.store.actionsOfEvent(id)).filter((a) => a.kind !== "checker_request");
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((a) => a.status !== "needs_confirmation" && a.status !== "cancelled")).toBe(true); // released, none cancelled
    await app.close();
  });

  it("medication confirmation needs a medication", async () => {
    const { app, voice, say, post, detail, get, adv } = await boot();
    const r = await say("Faltou o remédio.");
    const id = r.events[0].id;
    const c = (await detail(id)).confirmation;
    expect(c.kind).toBe("medication");
    expect(c.medication_options.length).toBeGreaterThan(0);
    expect(c.medication_options[0]).toEqual({ id: expect.any(String), name: expect.any(String), dose: expect.anything(), purpose: expect.anything() });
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

  it("one winner: confirm after reject is refused and writes nothing", async () => {
    const { app, voice, say, post, detail } = await boot();
    const id = (await say("Faltou o remédio.")).events[0].id;
    expect((await post(`${base}/${id}/reject`, { caregiver_id: "cg_pedro" })).statusCode).toBe(200);
    const late = await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria", medication_name: "Losartana" });
    expect(late.statusCode).toBe(409);
    expect(late.json()).toEqual({ error: "not_waiting" });
    const ev = (await voice.store.getEvent(id))!;
    expect(ev.status).toBe("rejected");
    expect(ev.details.medication_name).toBeUndefined();
    expect((await detail(id)).status).toBe("rejected");
    await app.close();
  });

  it("a failing confirm rolls back to pending and a retry succeeds", async () => {
    const { app, voice, say, post } = await boot();
    const id = (await say("Minha consulta é na quinta.")).events[0].id;
    const spy = vi.spyOn(voice.store, "releaseEventActions").mockRejectedValueOnce(new Error("boom"));
    expect((await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria" })).statusCode).toBe(500);
    spy.mockRestore();
    expect((await voice.store.getEvent(id))!.status).toBe("pending");
    expect((await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria" })).statusCode).toBe(200);
    await app.close();
  });

  it("WhatsApp link: the panel wins when it answered first", async () => {
    const { app, voice, sent, say, post } = await boot();
    const id = (await say("Faltou o remédio.")).events[0].id;
    await runDueActions(voice.deps);
    const token = sent[0]!.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;
    expect((await post(`${base}/${id}/reject`, { caregiver_id: "cg_pedro" })).statusCode).toBe(200);
    const late = await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/medication`, payload: { name: "Losartana" } });
    expect(late.statusCode).toBe(409);
    expect((await voice.store.getEvent(id))!.details.medication_name).toBeUndefined();
    const id2 = (await say("Faltou o remédio.")).events[0].id;
    await runDueActions(voice.deps);
    const token2 = sent.at(-1)!.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;
    expect((await post(`${base}/${id2}/confirm`, { caregiver_id: "cg_maria", medication_name: "Losartana" })).statusCode).toBe(200);
    const page = await app.inject({ method: "POST", url: `/api/voice/v1/check/${token2}/confirm` });
    expect(page.body).toContain("Já respondido");
    await app.close();
  });

  it("one winner: two concurrent confirms give exactly one 200 and one 409", async () => {
    const { app, say, post } = await boot();
    const id = (await say("Minha consulta é na quinta.")).events[0].id;
    const rs = await Promise.all([post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria" }), post(`${base}/${id}/confirm`, { caregiver_id: "cg_pedro" })]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const mixed = await say("Minha consulta é na sexta.");
    const id2 = mixed.events[0].id;
    const rs2 = await Promise.all([post(`${base}/${id2}/confirm`, { caregiver_id: "cg_maria" }), post(`${base}/${id2}/reject`, { caregiver_id: "cg_pedro" })]);
    expect(rs2.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    await app.close();
  });

  it("unknown person is 404, and the bearer token is required when one is set", async () => {
    const { app, post } = await boot();
    for (const a of ["confirm", "reject"]) {
      const r = await post(`/api/persons/nobody/messages/ev_x/${a}`, { caregiver_id: "cg_maria" });
      expect(r.statusCode).toBe(404);
      expect(r.json()).toEqual({ error: "person_not_found" });
    }
    expect((await app.inject({ method: "GET", url: "/api/persons/nobody/messages/ev_x" })).json()).toEqual({ error: "person_not_found" });
    await app.close();
    const guarded = await boot("secret");
    const url = `${base}/ev_x/confirm`;
    expect((await guarded.app.inject({ method: "POST", url, payload: { caregiver_id: "cg_maria" } })).statusCode).toBe(401);
    expect((await guarded.app.inject({ method: "POST", url: `${base}/ev_x/reject`, payload: { caregiver_id: "cg_maria" } })).statusCode).toBe(401);
    expect((await guarded.post(url, { caregiver_id: "cg_maria" })).statusCode).toBe(404); // with the token it gets through to the 404
    await guarded.app.close();
  });

  it("an unknown medication_id with no name is medication_required", async () => {
    const { app, post, detail, say } = await boot();
    const id = (await say("Faltou o remédio.")).events[0].id;
    const r = await post(`${base}/${id}/confirm`, { caregiver_id: "cg_maria", medication_id: "med_nope" });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toEqual({ error: "medication_required" });
    expect((await detail(id)).status).toBe("waiting");
    await app.close();
  });
});
