import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { createSimulatedAdapters } from "../../src/alerts/escalation/adapters/simulated.js";
import { createAgentStore } from "../../src/agent/store.js";
import { storeAgentData } from "../../src/agent/data.js";
import { runProactive } from "../../src/agent/proactive/engine.js";
import { RECURRENCE_MIN } from "../../src/agent/proactive/triggers.js";
import { storeFeed } from "../../src/agent/proactive/feed.js";
import { spParts, spYmd as spDateOf } from "../../src/agent/time.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { MongoRepository } from "../../src/db/mongo/repository.js";
import type { Repository } from "../../src/db/repository.js";
import { DEMO_PERSON_ID, seedDemoPersonFamily } from "../../src/db/seed.js";
import { SEED_FALL, SEED_RECADOS, seedFallHistory, spAt } from "../../src/onboarding/seed-history.js";
import { runDueActions, runDueReminders } from "../../src/voice/engine.js";
import { extractWithRules } from "../../src/voice/extract/rules.js";
import { repositoryDirectory } from "../../src/voice/directory.js";
import { runPolicies } from "../../src/voice/policies.js";
import { recordingGateway, boot, useApiMongo } from "../voice/boot.js";
import { suite } from "../voice/harness.js";
import { SEEDED } from "./seeded.js";

/**
 * Task 16: every new evaluator's Seu José comes with a week already lived (seed-history.ts): yesterday's fall,
 * consulta, remédio and saúde recados, and more recados over the week, so the Painel diary, its week strip and the
 * Insights screen open filled. Synthetic, final, person-scoped, and nothing about it is ever sent.
 */
useApiMongo();

const WA = "558188887777";
const OTHER_WA = "5581977776666";
const FORM = { name: "Avaliador Teste", callee: null, wait_s: 60, address: "Rua do Teste, 10, Boa Viagem", city: "Recife" };
const MEDS = [{ alias: "o da pressão", name: "Losartana", purpose: "pressão" }, { alias: "o da diabetes", name: "Metformina", purpose: "diabetes" }];

type Booted = Awaited<ReturnType<typeof boot>>;
interface Session { person_id: string; caregiver_id: string; device_id: string; access_code: string }

async function signUp(b: Booted, wa = WA, name = FORM.name): Promise<Session & { pending_id: string }> {
  const s = (await b.app.inject({ method: "POST", url: "/api/onboarding/start", payload: { ...FORM, name }, headers: { "x-forwarded-for": `203.0.113.${wa.length}${wa.at(-1)}` } })).json();
  await b.whatsapp!.inbound(wa, `NOLIE ${s.code}`);
  const done = (await b.app.inject({ method: "GET", url: `/api/onboarding/pending/${s.pending_id}` })).json();
  expect(done.status).toBe("done");
  return { ...done, pending_id: s.pending_id };
}
const bearer = (s: { access_code: string }) => ({ authorization: `Bearer ${s.access_code}` });
const get = async (b: Booted, s: Session, url: string) => {
  const res = await b.app.inject({ method: "GET", url, headers: bearer(s) });
  expect(res.statusCode, url).toBe(200);
  return res.json();
};
const shift = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** One day of recados, the way the Painel diary reads it (`?date=`). */
const day = async (b: Booted, s: Session, date: string) => (await get(b, s, `/api/persons/${s.person_id}/messages?date=${date}`)).items as Array<{ id: string; at: string; category: string; quote: string; action: string; status: string; task_id: string | null; agenda: unknown }>;
const incidents = async (b: Booted, s: Session) => (await get(b, s, `/api/persons/${s.person_id}/incidents?limit=100`)).incidents as Array<{ id: string; type: string; status: string; opened_at: string; resolution?: string; resolved_by?: string; note?: string; timeline: Array<{ kind: string }>; escalation?: { next_due_at?: string; steps: Array<{ status: string }> } }>;

describe("seed history: the copy and the dates (no database)", () => {
  it("days are São Paulo days: a signup at 00h30 in São Paulo still dates 'yesterday' on the previous São Paulo date", () => {
    // 00:30 in São Paulo on 29/11 is 03:30 UTC: the UTC date is already 29/11, and yesterday is 28/11.
    const signup = new Date("2026-11-29T03:30:00Z");
    expect(spDateOf(signup)).toBe("2026-11-29");
    expect(spAt(signup, -1, "08:40").toISOString()).toBe("2026-11-28T11:40:00.000Z");
    // 23:59 in São Paulo on 28/11 is 02:59 UTC on 29/11: yesterday is 27/11, not 28/11.
    const late = new Date("2026-11-29T02:59:00Z");
    expect(spDateOf(late)).toBe("2026-11-28");
    expect(spDateOf(spAt(late, -1, "16:20"))).toBe("2026-11-27");
  });

  it("yesterday has one fall and one recado of each other category; the week spans five or more of the last six days", () => {
    const yesterday = SEED_RECADOS.filter((r) => r.daysAgo === 1);
    expect(new Set(yesterday.map((r) => r.type))).toEqual(new Set(["medication_out", "exam_to_schedule", "symptom"]));
    expect(SEED_FALL.daysAgo).toBe(1);
    const days = new Set(SEED_RECADOS.map((r) => r.daysAgo));
    expect(days.size).toBeGreaterThanOrEqual(5);
    for (const d of days) expect(d >= 1 && d <= 6).toBe(true);
  });

  it("each quote is literal in its transcript and is what the speech rules extract from it", () => {
    for (const r of SEED_RECADOS) {
      const text = (s: string) => s.replaceAll("{dia}", "3");
      expect(text(r.transcript)).toContain(text(r.quote));
      const found = extractWithRules(text(r.transcript), { medications: MEDS });
      const same = found.find((e) => e.type === r.type && e.raw_quote === text(r.quote));
      expect(same, `${r.quote} → ${JSON.stringify(found)}`).toBeDefined();
      expect(found.some((e) => e.urgent), r.quote).toBe(false);
      if (r.details?.symptom) expect(same!.symptom).toBe(r.details.symptom);
      if (r.details?.body_part) expect(same!.body_part).toBe(r.details.body_part);
    }
  });

  it("no symptom or pain repeats often enough to wake the proactive 'recurring' nudge", () => {
    const labels = new Map<string, number>();
    for (const r of SEED_RECADOS) {
      const label = r.type === "pain" ? `dor ${r.details?.body_part}` : r.type === "symptom" ? r.details?.symptom : undefined;
      if (label) labels.set(label, (labels.get(label) ?? 0) + 1);
    }
    expect(Math.max(...labels.values())).toBeLessThan(RECURRENCE_MIN);
  });
});

suite("seed history: a new evaluator finds a week of Seu José's recados and insights", () => {
  it("yesterday's four items are in the diary's payloads, in their categories, and each opens its full detail", async () => {
    const b = await boot({ onboarding: true });
    const A = await signUp(b);
    const yesterday = shift(spDateOf(b.now()), -1);

    const items = await day(b, A, yesterday);
    expect(items.map((m) => m.category).sort()).toEqual(["Consulta", "Remédio", "Saúde"]);
    for (const m of items) expect(spDateOf(new Date(m.at))).toBe(yesterday);
    const remedio = items.find((m) => m.category === "Remédio")!;
    expect(remedio).toMatchObject({ quote: "O remédio da pressão tá acabando, só tem mais dois comprimidos.", status: "done", action: "Agente criou uma tarefa." });
    const consulta = items.find((m) => m.category === "Consulta")!;
    expect(consulta).toMatchObject({ quote: "O doutor Carlos pediu um exame de sangue.", status: "done", action: "Agente criou uma tarefa." });
    const saude = items.find((m) => m.category === "Saúde")!;
    expect(saude).toMatchObject({ quote: "Acordei com uma tontura hoje, passou depois do café.", status: "recorded", action: "Registrado." });

    // The detail of a recado: what was heard, what was understood, what the agent did.
    const detail = await get(b, A, `/api/persons/${A.person_id}/messages/${remedio.id}`);
    expect(detail.transcript).toBe("O remédio da pressão tá acabando, só tem mais dois comprimidos.");
    expect(detail.understood.medication).toMatchObject({ name: "Losartana", dose: "50 mg", alias: "o da pressão" });
    expect(detail.plan.steps).toEqual([expect.objectContaining({ kind: "todo", status: "done", summary: "Comprar remédio da pressão (Losartana 50 mg)" })]);
    expect(detail.confirmation).toBeNull();
    const exam = await get(b, A, `/api/persons/${A.person_id}/messages/${consulta.id}`);
    expect(exam.transcript).toBe("O doutor Carlos pediu um exame de sangue. Preciso marcar.");
    expect(exam.understood.exam).toBe("exame de sangue");
    const dizzy = await get(b, A, `/api/persons/${A.person_id}/messages/${saude.id}`);
    expect(dizzy.understood.symptom).toBe("tontura");
    // "Já apareceu antes": the dizziness of four days earlier.
    expect(JSON.stringify(dizzy)).toContain("Levantei da cama e fiquei meio tonto.");

    // The tasks: the medicine bought by the evaluator, the exam still waiting for someone.
    const tasks = (await get(b, A, `/api/persons/${A.person_id}/tasks?status=all`)).items as Array<{ id: string; title: string; event_id: string; owner: { kind: string }; done: { by: string; name: string } | null }>;
    expect(tasks.map((t) => [t.title, t.owner.kind, t.done?.name ?? null]).sort()).toEqual([
      ["Comprar remédio da pressão (Losartana 50 mg)", "person", FORM.name],
      ["Marcar exame de sangue", "none", null],
    ]);
    expect(tasks.find((t) => t.event_id === remedio.id)!.done!.by).toBe(A.caregiver_id);
    expect(remedio.task_id).toBe(tasks.find((t) => t.event_id === remedio.id)!.id);
    const task = await get(b, A, `/api/persons/${A.person_id}/tasks/${consulta.task_id}`);
    expect(task.source.quote).toBe("O doutor Carlos pediu um exame de sangue.");

    // The fall: resolved yesterday by the evaluator as the countdown ended, before any alert step went out.
    const [fall, ...others] = await incidents(b, A);
    expect(others).toEqual([]);
    expect(fall).toMatchObject({ type: "fall", status: "resolved", resolution: "ok_confirmed", resolved_by: A.caregiver_id, note: "Seu José escorregou na sala e já está bem, sem machucado." });
    expect(spDateOf(new Date(fall!.opened_at))).toBe(yesterday);
    const full = await get(b, A, `/api/incidents/${fall!.id}`);
    expect(full.timeline.map((t: { kind: string }) => t.kind)).toEqual(["detected", "checked", "alarm_started", "confirmed", "resolved"]);
    // Who closed it, in the detail.
    expect(full.timeline.at(-1)).toMatchObject({ kind: "resolved", actor: "caregiver", caregiver_id: A.caregiver_id, data: { resolution: "ok_confirmed" } });
    // No step was sent to anyone: no escalation at all, and no "WhatsApp enviado" anywhere.
    expect(full.escalation).toBeUndefined();
    expect(JSON.stringify(full)).not.toMatch(/WhatsApp|enviad|Ajudei/);
    expect(full.location).toMatchObject({ source: "registered", address: FORM.address });
    for (let i = 1; i < full.timeline.length; i++) expect(full.timeline[i].at >= full.timeline[i - 1].at).toBe(true);
    expect(Date.parse(full.closed_at)).toBeLessThan(b.now().getTime());
  });

  it("a signup just after midnight in São Paulo dates yesterday's items on the previous São Paulo day", async () => {
    const b = await boot({ onboarding: true });
    b.adv(10 * 3600 + 30 * 60); // Sunday 14:00 → Monday 00:30 in São Paulo (03:30 UTC)
    expect(spDateOf(b.now())).toBe("2026-11-16");
    const A = await signUp(b);
    const items = await day(b, A, "2026-11-15");
    expect(items.map((m) => m.category).sort()).toEqual(["Consulta", "Remédio", "Saúde"]);
    expect(items.find((m) => m.category === "Remédio")!.at).toBe("2026-11-15T11:40:00.000Z"); // 08h40 in São Paulo
    expect((await incidents(b, A))[0]!.opened_at).toBe("2026-11-15T19:20:00.000Z"); // 16h20
    expect(await day(b, A, "2026-11-16")).toEqual([]);
  });

  it("the week strip has recados on five or more of the last seven days, and the Insights answer is already filled", async () => {
    const b = await boot({ onboarding: true });
    const A = await signUp(b);
    const today = spDateOf(b.now());
    const perDay = await Promise.all(Array.from({ length: 7 }, (_, i) => day(b, A, shift(today, -i))));
    expect(perDay.filter((items) => items.length > 0).length).toBeGreaterThanOrEqual(5);
    expect(perDay.flat()).toHaveLength(SEEDED.recados);
    expect(new Set(perDay.flat().map((m) => m.category))).toEqual(new Set(["Saúde", "Remédio", "Consulta"]));

    const insights = await get(b, A, `/api/persons/${A.person_id}/insights`);
    expect(insights.total).toBe(SEEDED.recados);
    expect(insights.counts.symptoms).toEqual({ cansaço: 1, tontura: 2, "sono ruim": 1 });
    expect(insights.counts.pain_by_body_part).toEqual({ joelho: 2 });
    expect(insights.counts.by_type).toMatchObject({ medication_missed: 2, medication_out: 1, appointment: 1, question_for_doctor: 1, exam_to_schedule: 1 });
    expect(insights.highlights.map((h: { kind: string; label: string; count: number }) => [h.kind, h.label, h.count])).toEqual(expect.arrayContaining([
      ["symptom", "tontura", 2], ["pain", "joelho", 2], ["medication_missed", "esqueceu o remédio", 2], ["medication_out", "remédio acabando", 1], ["appointment", "consulta registrada", 1],
    ]));
    expect(insights.text).toContain("2 relatos de dor (joelho 2)");
    // The cardiology appointment with Dra. Helena is coming up (Thursday 14h, four days after this Sunday).
    expect(insights.next_appointment).toMatchObject({ label: "quinta, 14h", noted: [] });
    const appointment = (await day(b, A, shift(today, -6))).find((m) => m.category === "Consulta")!;
    expect(appointment.quote).toBe("A consulta com a doutora Helena, a cardiologista, ficou para o dia 19, às duas da tarde.");
    expect(appointment).toMatchObject({ status: "done", action: "Agente marcou na agenda do Nolie.", agenda: expect.objectContaining({ label: "Qui 14h" }) });
  });

  it("nothing about it is ever sent: no escalation step, worker action, reminder, eve message, clarification or nudge", async () => {
    const sends: string[] = [];
    const b = await boot({ onboarding: true, adapters: createSimulatedAdapters({ onSend: (step) => sends.push(step.channel) }) });
    const A = await signUp(b);
    b.whatsapp!.texts.length = 0;
    const [fall] = await b.repository.listIncidentsByPerson(A.person_id);
    expect(fall!.escalation).toBeUndefined();

    const agentStore = await createAgentStore(mongoose.connection.db!);
    await agentStore.setPrefs(A.caregiver_id, { whatsapp: true, feed: true });
    const proactive = recordingGateway();
    const directory = repositoryDirectory(b.repository, { whatsappOwnerOnly: true });
    const pass = () => runProactive({
      personIds: () => b.repository.listActiveDemoPersonIds(),
      data: (personId) => storeAgentData({ store: b.voice.store, directory, personId, now: b.now }),
      directory, store: agentStore, feed: storeFeed(b.voice.store), gateway: proactive.gateway,
      policy: { enabled: true, quietStartHour: 23, quietEndHour: 6, maxPerDay: 10 }, now: b.now,
    });

    // Sunday 14h (the signup) to Wednesday 16h (the eve of Thursday's appointment), hour by hour.
    for (let hour = 0; hour <= 74; hour++) {
      expect(await b.app.conductor.tick()).toBe(0);
      await runDueActions(b.voice.deps);
      await runDueReminders(b.voice.deps);
      expect(await runPolicies(b.voice.deps)).toEqual({ stale_checks: 0, appointment_eve: 0 });
      expect(await b.voice.clarify!.run()).toEqual({ asked: 0 });
      // The weekly summary goes out every Sunday at 18h whatever was said: it is not about the seeded items.
      const { hour: spHour, weekday } = spParts(b.now());
      if (!(weekday === 0 && spHour === 18)) expect(await pass()).toEqual({ delivered: 0, skipped: 0 });
      b.adv(3600);
    }
    expect(sends).toEqual([]);
    expect(b.sent).toEqual([]);
    expect(b.whatsapp!.texts).toEqual([]);
    expect(proactive.texts).toEqual([]);
    expect(await b.voice.store.outboxOf(A.person_id)).toEqual([]);
    expect(await b.repository.listIncidentsByPerson(A.person_id)).toEqual([fall]);
  });

  it("Sair erases every seeded row; another evaluator's week stays", async () => {
    const b = await boot({ onboarding: true });
    const A = await signUp(b);
    const B = await signUp(b, OTHER_WA, "Bruno Avaliador");
    const store = b.voice.store;
    const rows = async (personId: string) => Promise.all([
      ...(["utterances", "events", "actions", "todo_items", "appointments", "reminders", "outbox"] as const).map((c) => store.count(c, { elder_id: personId })),
      b.repository.listIncidentsByPerson(personId).then((x) => x.length),
    ]);
    const full = [SEEDED.recados, SEEDED.recados, SEEDED.actions, SEEDED.tasks, SEEDED.appointments, 0, 0, 1];
    expect(await rows(A.person_id)).toEqual(full);
    const [fall] = await b.repository.listIncidentsByPerson(A.person_id);

    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(A) })).statusCode).toBe(200);
    expect(await rows(A.person_id)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await b.repository.getIncident(fall!.id)).toBeUndefined();
    expect(await rows(B.person_id)).toEqual(full);
  });

  it("two evaluators each get their own week; neither's routes show the other's", async () => {
    const b = await boot({ onboarding: true });
    const A = await signUp(b);
    const B = await signUp(b, OTHER_WA, "Bruno Avaliador");
    const yesterday = shift(spDateOf(b.now()), -1);
    const [aItems, bItems] = [await day(b, A, yesterday), await day(b, B, yesterday)];
    expect(aItems).toHaveLength(3);
    expect(bItems).toHaveLength(3);
    expect(aItems.some((m) => bItems.some((n) => n.id === m.id))).toBe(false);
    const [aFall, bFall] = [(await incidents(b, A))[0]!, (await incidents(b, B))[0]!];
    expect(aFall.id).not.toBe(bFall.id);
    expect(bFall.resolved_by).toBe(B.caregiver_id);

    // A's code opens nothing of B's: the access guard answers 403 for another person's ids (access.ts: the person
    // routes by `:personId`, the incident by its owner), before any route looks the id up.
    const bTask = bItems.find((m) => m.task_id)!;
    for (const url of [
      `/api/persons/${B.person_id}/messages?date=${yesterday}`, `/api/persons/${B.person_id}/messages/${bItems[0]!.id}`, `/api/persons/${B.person_id}/tasks?status=all`,
      `/api/persons/${B.person_id}/tasks/${bTask.task_id}`, `/api/persons/${B.person_id}/incidents`, `/api/persons/${B.person_id}/insights`, `/api/incidents/${bFall.id}`,
    ]) {
      const res = await b.app.inject({ method: "GET", url, headers: bearer(A) });
      expect(res.statusCode, url).toBe(403);
    }
    // Under A's own person the guard lets it through, and the routes do not find B's ids there: 404.
    expect((await b.app.inject({ method: "GET", url: `/api/persons/${A.person_id}/messages/${bItems[0]!.id}`, headers: bearer(A) })).statusCode).toBe(404);
    expect((await b.app.inject({ method: "GET", url: `/api/persons/${A.person_id}/tasks/${bTask.task_id}`, headers: bearer(A) })).statusCode).toBe(404);
  });

  it("'Entrar no meu cadastro' opens the same Seu José without a second week", async () => {
    const b = await boot({ onboarding: true });
    const A = await signUp(b);
    const s = (await b.app.inject({ method: "POST", url: "/api/onboarding/start", payload: FORM, headers: { "x-forwarded-for": "203.0.113.50" } })).json();
    await b.whatsapp!.inbound(WA, `NOLIE ${s.code}`);
    const entered = await b.app.inject({ method: "POST", url: `/api/onboarding/enter/${s.pending_id}` });
    expect(entered.statusCode).toBe(200);
    expect(entered.json().person_id).toBe(A.person_id);
    expect(await b.voice.store.count("events", { elder_id: A.person_id })).toBe(SEEDED.recados);
    expect(await b.repository.listIncidentsByPerson(A.person_id)).toHaveLength(1);
  });

  it("the fall is stored the same in MongoDB as in memory (every field of the past timeline survives)", async () => {
    await boot({ seedFixed: false }); // a fresh database on the shared connection
    await mongoose.syncIndexes();
    const now = new Date("2026-11-29T15:00:00Z");
    const write = async (repo: Repository) => {
      await seedDemoPersonFamily(repo, { personId: "person_x", owner: { caregiverId: "cg_x", name: "Avaliador Teste", phone: "+5581988887777" }, callee: null, waitS: 30, address: FORM.address, deviceId: "wristband-x", now });
      const { id: _id, version: _version, ...rest } = await seedFallHistory(repo, { personId: "person_x", deviceId: "wristband-x", owner: { caregiverId: "cg_x" }, now });
      const [stored] = await repo.listIncidentsByPerson("person_x");
      expect(stored).toMatchObject(rest);
      return rest;
    };
    const mongo = await write(new MongoRepository());
    expect(mongo).toEqual(await write(new InMemoryRepository()));
    expect(mongo.status).toBe("resolved");
    expect(mongo.resolved_by).toBe("cg_x");
    expect(mongo.escalation).toBeUndefined();
  });

  it("mode \"0\": the fixed Seu José gets no history", async () => {
    const b = await boot();
    expect(await b.voice.store.count("utterances", {})).toBe(0);
    expect(await b.voice.store.count("events", {})).toBe(0);
    expect(await b.voice.store.count("todo_items", {})).toBe(0);
    expect(await b.voice.store.count("appointments", {})).toBe(0);
    expect(await b.repository.listIncidentsByPerson(DEMO_PERSON_ID)).toEqual([]);
    expect((await b.get(`/api/persons/${DEMO_PERSON_ID}/messages?range=week`)).items).toEqual([]);
  });
});
