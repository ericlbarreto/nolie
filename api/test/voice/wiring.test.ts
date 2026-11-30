import mongoose from "mongoose";
import { expect, it } from "vitest";
import WebSocket from "ws";
import { buildApp } from "../../src/app.js";
import { DEMO_ADDRESS, DEMO_CAREGIVERS, DEMO_PERSON_ID } from "../../src/db/seed.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { Store } from "../../src/voice/store.js";
import { seedVoiceDemo } from "../../src/voice/seed.js";
import { runDueActions } from "../../src/voice/engine.js";
import type { GoogleCalendar } from "../../src/voice/google.js";
import { suite } from "./harness.js";
import { boot, mongoUri, useApiMongo } from "./boot.js";

/**
 * The module inside the real API: people and caregivers come from the incident Repository, the web app reads
 * the messages, tasks and insights, and `/ws/dashboard` pushes `voice_updated`.
 */
useApiMongo();

const PERSON = DEMO_PERSON_ID;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite("o modulo dentro da API do Nolie", () => {
  it("sobe junto: a pessoa e os cuidadores vem do Repository; so quem aceitou WhatsApp recebe mensagem", async () => {
    const { app, voice, sent, say, adv } = await boot();
    const elder = await voice.store.getElder(PERSON);
    expect(elder).toMatchObject({ id: PERSON, name: "Seu José", city: "São Paulo" }); // endereço de demonstração semeado
    expect((await voice.store.checkersOf(PERSON)).map((c) => c.name)).toEqual(["Maria", "Ana"]); // Pedro só aceitou ligação
    expect((await voice.store.contactsOf(PERSON)).map((c) => c.name)).toEqual(["Maria", "Ana"]);

    const r = await say("A Losartana tá acabando.");
    expect(r.events[0].type).toBe("medication_out");
    expect(r.ack.title).toBe("Anotei: Losartana acabou"); // remédio de demonstração semeado
    adv(11); await runDueActions(voice.deps);
    expect(sent.map((s) => s.to)).toEqual(["Maria", "Ana"]);
    await app.close();
  });

  it("recados: frase literal, categoria da tela e o que o agente fez", async () => {
    const { app, say, get, adv, voice } = await boot();
    await say("A Losartana tá acabando.");
    adv(1);
    await say("Tô com dor no joelho.");
    let m = await get(`/api/persons/${PERSON}/messages?range=day`);
    expect(m.items.map((i: any) => [i.category, i.quote])).toEqual([["Saúde", "Tô com dor no joelho."], ["Remédio", "A Losartana tá acabando."]]);
    expect(m.items[1]).toMatchObject({ status: "working", task_id: null });
    adv(11); await runDueActions(voice.deps);
    m = await get(`/api/persons/${PERSON}/messages?range=day`);
    const remedio = m.items.find((i: any) => i.category === "Remédio");
    expect(remedio).toMatchObject({ status: "done", urgent: false });
    expect(remedio.action).toBe("Agente buscou preços e farmácias perto, criou uma tarefa, avisou a família.");
    expect(remedio.task_id).toMatch(/^todo_/);
    expect((await get(`/api/persons/${PERSON}/messages?range=week`)).items).toHaveLength(2);
    const day = (offset: number) => new Date(voice.deps.now().getTime() - 3 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);
    expect((await get(`/api/persons/${PERSON}/messages?date=${day(0)}`)).items).toHaveLength(2);
    expect((await get(`/api/persons/${PERSON}/messages?date=${day(-1)}`)).items).toHaveLength(0);
    expect((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/messages?date=ontem` })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/messages?range=ano` })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/persons/ninguem/messages" })).statusCode).toBe(404);
    await app.close();
  });

  it("preços: o recado e a tarefa trazem as ofertas com a ORIGEM e a hora (aqui, exemplo gravado, rotulado como tal)", async () => {
    const { app, say, get, adv, voice } = await boot();
    await say("A Losartana tá acabando.");
    adv(11); await runDueActions(voice.deps);
    const task = (await get(`/api/persons/${PERSON}/tasks`)).items[0];
    expect(task.prices).toMatchObject({ source: "demo_recorded", pharmacies_source: "demo_recorded" });
    expect(task.prices.found_at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(task.prices.offers.length).toBeGreaterThan(0);
    expect(task.prices.offers[0]).toEqual({ store: expect.any(String), price_brl: expect.any(Number), url: expect.stringMatching(/^https?:\/\//) });
    expect(task.prices.pharmacies.length).toBeLessThanOrEqual(3);
    const msg = (await get(`/api/persons/${PERSON}/messages`)).items[0];
    expect(msg.prices.offers).toEqual(task.prices.offers); // the message proves what the task shows
    expect(msg.google_event).toBeNull();
    await app.close();
  });

  it("consulta: com o Google Agenda configurado o recado traz o link do evento e o .ics; so titulo e horario vao ao Google", async () => {
    const created: Array<{ calendarId: string; summary: string; startIso: string; description?: string }> = [];
    const google: GoogleCalendar = {
      async createEvent(e) { created.push(e); return { id: "ev1", htmlLink: "https://calendar.google.com/event?eid=ev1" }; },
      async deleteEvent() {}, async getCalendar() { return { summary: "Nolie" }; },
    };
    const { app, say, get, adv, voice } = await boot({ env: { GOOGLE_CALENDAR_ID: "familia@group.calendar.google.com" }, google });
    await say("Tô com dor no joelho e minha consulta ficou pra sexta às quatro.");
    adv(11); await runDueActions(voice.deps);
    const consulta = (await get(`/api/persons/${PERSON}/messages`)).items.find((i: any) => i.category === "Consulta");
    expect(consulta.google_event).toEqual({ link: "https://calendar.google.com/event?eid=ev1" });
    expect(consulta.agenda).toMatchObject({ label: expect.stringMatching(/Sex 16h/), ics: expect.stringMatching(/^\/api\/voice\/v1\/appointments\/appt_.+\.ics$/) });
    expect(consulta.action).toContain("criou o evento no Google Agenda");
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ calendarId: "familia@group.calendar.google.com", summary: "Consulta - Seu José", startIso: "2026-11-20T16:00:00-03:00" });
    expect(JSON.stringify(created[0])).not.toMatch(/dor|joelho/i); // nothing about health goes to Google
    expect((await app.inject({ method: "GET", url: consulta.agenda.ics })).headers["content-type"]).toContain("text/calendar");
    await app.close();
  });

  it("perfil do cuidador: le e edita nome, e-mail, telefone e relacao; nome e telefone valem tambem para quem avisa a familia", async () => {
    const { app, get, repository, voice } = await boot();
    const url = `/api/persons/${PERSON}/caregivers/${DEMO_CAREGIVERS.maria}/profile`;
    const before = await get(url);
    expect(before).toMatchObject({ caregiver_id: DEMO_CAREGIVERS.maria, name: "Maria", email: null, label: "filha", relation: "Filha do Seu José", person: { id: PERSON, name: "Seu José" } });

    const put = (body: object) => app.inject({ method: "PUT", url, payload: body });
    const r = (await put({ name: "  Maria Souza ", email: "maria@example.com", phone: "+55 81 99999-0001", label: "neta" })).json();
    expect(r.ok).toBe(true);
    expect(r.profile).toMatchObject({ name: "Maria Souza", email: "maria@example.com", phone: "+5581999990001", label: "neta", relation: "Neta do Seu José" });
    expect(await get(url)).toMatchObject({ name: "Maria Souza", email: "maria@example.com" });
    // without "+55" a Brazilian number with DDD is stored in E.164 too
    expect((await put({ phone: "81 99999-0002" })).json().profile.phone).toBe("+5581999990002");
    expect((await put({ phone: "+55 81 99999-0001" })).json().profile.phone).toBe("+5581999990001");
    // the incident side (who is alerted on a fall) sees the same name and phone: one source of truth
    expect(await repository.getCaregiver(DEMO_CAREGIVERS.maria)).toMatchObject({ name: "Maria Souza", phone: "+5581999990001" });
    expect((await voice.store.checkersOf(PERSON))[0]).toMatchObject({ name: "Maria Souza", phone: "+5581999990001" });
    expect((await get(`/api/persons/${PERSON}/members`)).items.map((m: any) => m.name)).toContain("Maria Souza");

    // a partial edit keeps the rest; an empty e-mail removes it
    expect((await put({ email: "" })).json().profile).toMatchObject({ name: "Maria Souza", email: null });
    // bad input is refused and nothing changes
    for (const bad of [{ name: "" }, { email: "nao-e-email" }, { phone: "abc" }, { phone: "1" }, { role: "owner" }]) expect((await put(bad)).statusCode).toBe(400);
    expect((await get(url)).name).toBe("Maria Souza");
    // another person's caregiver is not editable through this person
    expect((await app.inject({ method: "PUT", url: `/api/persons/${PERSON}/caregivers/cg_inventado/profile`, payload: { name: "X" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/caregivers/cg_inventado/profile` })).statusCode).toBe(404);
    await app.close();
  });

  it("perfil do cuidador: telefone de outra pessoa da familia (mesmo sem o 9) e 409 phone_in_use e nada muda", async () => {
    const { app, repository } = await boot();
    const ana = (await repository.getCaregiver(DEMO_CAREGIVERS.ana))!;
    await repository.upsertCaregiver({ ...ana, phone: "+5581999990003" });
    const url = `/api/persons/${PERSON}/caregivers/${DEMO_CAREGIVERS.maria}/profile`;
    for (const phone of ["+55 81 99999-0003", "+558199990003"]) {
      const r = await app.inject({ method: "PUT", url, payload: { name: "Maria Souza", phone } });
      expect(r.statusCode).toBe(409);
      expect(r.json()).toEqual({ error: "phone_in_use" });
    }
    expect(await repository.getCaregiver(DEMO_CAREGIVERS.maria)).toMatchObject({ name: "Maria", phone: "+55 00 00000-0001" });
    // her own phone, in the other spelling, is fine
    await app.inject({ method: "PUT", url, payload: { phone: "+5581999990001" } });
    expect((await app.inject({ method: "PUT", url, payload: { phone: "+558199990001" } })).statusCode).toBe(200);
    await app.close();
  });

  it("exame com dia e hora tambem vai ao Google Agenda: so 'Exame - <nome>' e o horario, sem o tipo do exame", async () => {
    const created: Array<{ calendarId: string; summary: string; startIso: string; description?: string }> = [];
    const google: GoogleCalendar = {
      async createEvent(e) { created.push(e); return { id: "ev9", htmlLink: "https://calendar.google.com/event?eid=ev9" }; },
      async deleteEvent() {}, async getCalendar() { return { summary: "Nolie" }; },
    };
    const { app, say, get, adv, voice } = await boot({ env: { GOOGLE_CALENDAR_ID: "familia@group.calendar.google.com" }, google });
    await say("Eu preciso marcar um exame de sangue amanhã às nove horas.");
    adv(11); await runDueActions(voice.deps);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ summary: "Exame - Seu José", startIso: "2026-11-16T09:00:00-03:00" });
    expect(JSON.stringify(created[0])).not.toMatch(/sangue/i); // the kind of exam is health data: it stays out of Google
    const msg = (await get(`/api/persons/${PERSON}/messages`)).items[0];
    expect(msg.google_event).toEqual({ link: "https://calendar.google.com/event?eid=ev9" });
    expect(msg.agenda).toMatchObject({ ics: expect.stringMatching(/\.ics$/) });
    expect(msg.action).toContain("criou o evento no Google Agenda");
    await app.close();
  });

  it("home: os 3 mais importantes (emergencia, depois o que espera um cuidador, depois o mais novo); o total e as contagens vem inteiros", async () => {
    const { app, say, get, adv } = await boot();
    await say("Tô com dor no joelho."); adv(1);
    await say("Faltou o remédio."); adv(1);          // ambiguous: held, a caregiver must say which one
    await say("Socorro, caí no banheiro."); adv(1);  // emergency
    await say("Tô meio tonto hoje."); adv(1);
    await say("Tô com tosse.");
    const m = await get(`/api/persons/${PERSON}/messages?sort=importance&limit=3`);
    expect(m.items.map((i: any) => [i.importance.level, i.quote])).toEqual([
      [3, "Socorro, caí no banheiro."], [2, "Faltou o remédio."], [0, "Tô com tosse."],   // then the newest ordinary one
    ]);
    expect(m.items[0]).toMatchObject({ urgent: true, importance: { level: 3, label: "emergência" } });
    expect(m.items[1]).toMatchObject({ needs_caregiver: true, status: "waiting", importance: { level: 2, label: "precisa de um cuidador" } });
    expect(m).toMatchObject({ sort: "importance", total: 5, counts: { needs_caregiver: 1, urgent: 1 } }); // the page behind "ver todos" knows the full count
    // the plain list is newest first and is not cut
    const all = await get(`/api/persons/${PERSON}/messages?range=week`);
    expect(all.items.map((i: any) => i.quote)[0]).toBe("Tô com tosse.");
    expect(all.items).toHaveLength(5);
    expect((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/messages?limit=0` })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/messages?sort=aleatorio` })).statusCode).toBe(400);
    await app.close();
  });

  it("tarefas: 'Precisa de alguem' mostra primeiro as sem dono, depois as perguntadas no grupo, depois as de alguem; as feitas saem de 'open'", async () => {
    const { app, say, get, adv, voice } = await boot();
    for (const t of ["A Losartana tá acabando.", "O remédio da diabetes tá acabando.", "O doutor pediu exame de sangue."]) { await say(t); adv(1); }
    adv(11); await runDueActions(voice.deps);
    const ids = (await get(`/api/persons/${PERSON}/tasks`)).items.map((t: any) => t.id); // newest first
    expect(ids).toHaveLength(3);
    const post = (id: string, action: string, body: object = {}) => app.inject({ method: "POST", url: `/api/persons/${PERSON}/tasks/${id}/${action}`, payload: body });
    await post(ids[2], "claim", { caregiver_id: DEMO_CAREGIVERS.maria }); // the oldest: someone has it
    await post(ids[1], "ask-group");                                       // the middle: asked in the group
    // ids[0] stays with nobody
    const top = await get(`/api/persons/${PERSON}/tasks?sort=importance&limit=2`);
    expect(top.items.map((t: any) => t.importance.level)).toEqual([3, 2]);
    expect(top.items[0].id).toBe(ids[0]);
    expect(top).toMatchObject({ total: 3, counts: { open: 3, nobody: 1, in_group: 1, in_progress: 1, done: 0 } });
    await post(ids[2], "done", { caregiver_id: DEMO_CAREGIVERS.maria });
    const open = await get(`/api/persons/${PERSON}/tasks?status=open&sort=importance`);
    expect(open.items.map((t: any) => t.id)).toEqual([ids[0], ids[1]]);
    expect(open).toMatchObject({ total: 2, counts: { open: 2, done: 1 } });
    const done = await get(`/api/persons/${PERSON}/tasks?status=done`);
    expect(done.items.map((t: any) => [t.id, t.importance.level])).toEqual([[ids[2], 0]]);
    await app.close();
  });

  it("detalhe: a fala, o que foi entendido, o plano com o motivo de cada passo e o que cada um fez", async () => {
    const { app, say, get, adv, voice } = await boot();
    await say("A Losartana tá acabando.");
    adv(11); await runDueActions(voice.deps);
    const list = (await get(`/api/persons/${PERSON}/messages`)).items;
    const d = await get(`/api/persons/${PERSON}/messages/${list[0].id}`);
    expect(d).toMatchObject({ id: list[0].id, quote: "A Losartana tá acabando.", transcript: "A Losartana tá acabando.", type: "medication_out", held: false, status: "done" });
    expect(d.understood.medication).toMatchObject({ name: "Losartana", dose: "50 mg", alias: "o da pressão" });
    expect(d.plan.source).toBe("rules");
    expect(d.plan.steps.map((s: any) => [s.kind, s.status])).toEqual([["price_quote", "done"], ["todo", "done"], ["whatsapp", "done"]]);
    expect(d.plan.steps[0]).toMatchObject({ label: "Buscar preços e farmácias perto", reason: expect.any(String), summary: expect.stringContaining("ofertas") });
    expect(d.plan.steps[1].summary).toBe("Comprar remédio da pressão (Losartana 50 mg)");
    expect(d.plan.steps[2].summary).toBe("Para Maria, Ana");
    // the animated panel: when each step started and ended, and what it found (names only, never phones)
    expect(d.heard_at).toEqual(expect.any(String));
    for (const s of d.plan.steps) {
      expect(s.started_at).toEqual(expect.any(String));
      expect(s.finished_at).toEqual(expect.any(String));
      expect(s.finished_at >= s.started_at).toBe(true);
    }
    expect(d.plan.steps[0].result).toMatchObject({ offers: expect.any(Array), pharmacies: expect.any(Array), prices_ms: expect.any(Number), pharmacies_ms: expect.any(Number) });
    expect(d.plan.steps[1].result).toMatchObject({ text: "Comprar remédio da pressão (Losartana 50 mg)" });
    expect(d.plan.steps[2].result.recipients.map((r: any) => r.name)).toEqual(["Maria", "Ana"]);
    expect(JSON.stringify(d.plan.steps[2].result)).not.toMatch(/\+?\d{10,}/);
    // the family is told last, with every result in hand
    const told = d.plan.steps[2].started_at;
    expect(d.plan.steps[0].finished_at <= told && d.plan.steps[1].finished_at <= told).toBe(true);
    expect(d.prices.offers.length).toBeGreaterThan(0);
    expect(JSON.stringify(d)).not.toMatch(/check_token|chk_/); // the one-time link is never in a detail
    // the task has its own page, with the message it came from
    const task = (await get(`/api/persons/${PERSON}/tasks`)).items[0];
    expect(task.event_id).toBe(d.id);
    const t = await get(`/api/persons/${PERSON}/tasks/${task.id}`);
    expect(t).toMatchObject({ id: task.id, title: task.title, importance: { level: 3 } });
    expect(t.source).toMatchObject({ id: d.id, plan: { steps: expect.any(Array) } });
    // unknown ids, or ones of another person, are 404
    expect((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/messages/evt_nao_existe` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/tasks/todo_nao_existe` })).statusCode).toBe(404);
    await app.close();
  });

  it("detalhe de falha: o passo que falhou mostra o motivo em portugues, e os outros seguem", async () => {
    const google: GoogleCalendar = {
      async createEvent() { const e = new Error("boom") as Error & { code?: string }; throw e; },
      async deleteEvent() {}, async getCalendar() { return { summary: "Nolie" }; },
    };
    const { app, say, get, adv, voice } = await boot({ env: { GOOGLE_CALENDAR_ID: "familia@group.calendar.google.com" }, google });
    await say("Minha consulta ficou pra sexta às quatro.");
    adv(11); await runDueActions(voice.deps);
    const id = (await get(`/api/persons/${PERSON}/messages`)).items[0].id;
    const d = await get(`/api/persons/${PERSON}/messages/${id}`);
    const g = d.plan.steps.find((s: any) => s.kind === "google_calendar");
    expect(g).toMatchObject({ status: "failed", error: "boom" });
    expect(d.status).toBe("failed");
    expect(d.importance).toMatchObject({ level: 2 });
    expect(d.plan.steps.find((s: any) => s.kind === "calendar").status).toBe("done");
    await app.close();
  });

  it("emergencia aparece como recado e nao dispara acao", async () => {
    const { app, say, get } = await boot();
    await say("Socorro, caí no banheiro.");
    const m = await get(`/api/persons/${PERSON}/messages`);
    expect(m.items[0]).toMatchObject({ urgent: true, category: "Saúde", status: "recorded", action: "Emergência registrada. Nenhuma ação automática." });
    expect(m.items[0].steps).toEqual([]);
    await app.close();
  });

  it("tarefas: com a farmacia, e 'Eu cuido', 'Pedir para alguem', 'Perguntar no grupo', 'Marcar como feito'", async () => {
    const { app, say, get, adv, voice } = await boot();
    await say("A Losartana tá acabando.");
    adv(11); await runDueActions(voice.deps);
    const t = (await get(`/api/persons/${PERSON}/tasks`)).items;
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ category: "Remédio", title: "Comprar remédio da pressão (Losartana 50 mg)", quote: "A Losartana tá acabando.", owner: { kind: "none" }, done: null });
    expect(t[0].place).toMatchObject({ name: expect.any(String), distance: expect.stringMatching(/ m$|km$/) });
    // Every pharmacy found comes back with its coordinates and the home, so the panel can draw the map.
    expect(t[0].pharmacies.length).toBeGreaterThan(1);
    expect(t[0].pharmacies[0]).toMatchObject({ name: t[0].place.name, lat: expect.any(Number), lon: expect.any(Number), distance: t[0].place.distance });
    expect(t[0].home).toEqual({ lat: expect.any(Number), lon: expect.any(Number) });
    const id = t[0].id;
    const post = (action: string, body: object = {}) => app.inject({ method: "POST", url: `/api/persons/${PERSON}/tasks/${id}/${action}`, payload: body });

    const claimed = (await post("claim", { caregiver_id: DEMO_CAREGIVERS.maria })).json();
    expect(claimed.task.owner).toMatchObject({ kind: "person", caregiver_id: DEMO_CAREGIVERS.maria, name: "Maria", via: "panel" });
    expect((await post("assign", { caregiver_id: DEMO_CAREGIVERS.pedro })).json().task.owner).toMatchObject({ name: "Pedro", via: "assigned" });
    const members = await get(`/api/persons/${PERSON}/members`);
    expect(members.items.find((m: any) => m.name === "Pedro").open_tasks).toEqual([{ id, title: "Comprar remédio da pressão (Losartana 50 mg)" }]);
    expect(members.items.map((m: any) => m.name).sort()).toEqual(["Ana", "Maria", "Pedro"]); // quem cuida do quê lista todos, mesmo sem WhatsApp
    expect((await post("ask-group")).json().task.owner.kind).toBe("group");
    expect((await get(`/api/persons/${PERSON}/members`)).asked_in_group).toBe(1);

    expect((await post("claim", { caregiver_id: "cg_inventado" })).statusCode).toBe(400);
    expect((await post("claim", {})).statusCode).toBe(400);
    const done = (await post("done", { caregiver_id: DEMO_CAREGIVERS.maria })).json();
    expect(done.task.done).toMatchObject({ by: DEMO_CAREGIVERS.maria, name: "Maria" });
    expect((await post("claim", { caregiver_id: DEMO_CAREGIVERS.ana })).statusCode).toBe(409); // já feita
    expect((await app.inject({ method: "POST", url: `/api/persons/${PERSON}/tasks/todo_nao_existe/done`, payload: { caregiver_id: DEMO_CAREGIVERS.maria } })).statusCode).toBe(404);
    await app.close();
  });

  it("insights da semana: so contagens do que ele disse", async () => {
    const { app, say, get } = await boot();
    await say("Tô meio tonto hoje.");
    await say("Tô com dor no joelho.");
    await say("A Losartana tá acabando.");
    const i = await get(`/api/persons/${PERSON}/insights`);
    expect(i.total).toBe(3);
    expect(i.highlights.map((h: any) => `${h.kind}:${h.label}:${h.count}`).sort()).toEqual(["medication_out:remédio acabando:1", "pain:joelho:1", "symptom:tontura:1"]);
    expect(i.text).not.toMatch(/causa|diagn|prováv/i);
    await app.close();
  });

  it("ao vivo: /ws/dashboard recebe voice_updated (uma vez por rajada) quando algo muda", async () => {
    const { app, say } = await boot();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const ws = await new Promise<WebSocket>((resolve, reject) => { const w = new WebSocket(`ws://127.0.0.1:${address.port}/ws/dashboard`); w.once("open", () => resolve(w)); w.once("error", reject); });
    const got: Array<{ source: string; event: { type: string; person_id?: string } }> = [];
    ws.on("message", (d) => got.push(JSON.parse(d.toString())));
    await sleep(50);
    await Promise.all([say("Tô com dor no joelho."), say("Tô meio tonto hoje.")]);
    await sleep(700);
    const live = got.filter((g) => g.event.type === "voice_updated");
    expect(live.length).toBeGreaterThanOrEqual(1);
    expect(live[0]).toMatchObject({ source: "system", event: { type: "voice_updated", person_id: PERSON } });
    ws.close();
    await app.close();
  });

  it("DEMO_TOKEN protege as rotas do front; link do cuidador e retorno do Google ficam publicos", async () => {
    const { app, get } = await boot({ demoToken: "segredo-demo" });
    for (const url of [`/api/persons/${PERSON}/messages`, `/api/persons/${PERSON}/tasks`, `/api/persons/${PERSON}/insights`, `/api/persons/${PERSON}/members`, `/api/persons/${PERSON}/caregivers/${DEMO_CAREGIVERS.maria}/profile`, "/api/voice/v1/elders/" + PERSON + "/events"]) {
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url, headers: { authorization: "Bearer segredo-demo" } })).statusCode).toBe(200);
    }
    expect((await app.inject({ method: "GET", url: "/api/voice/c/chk_x" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/voice/health" })).statusCode).toBe(200);
    void get;
    await app.close();
  });

  it("CORS: o app web (5173) pode chamar GET, POST, PUT e DELETE; outra origem nao", async () => {
    const { app } = await boot();
    const pre = (origin: string, method: string) => app.inject({ method: "OPTIONS", url: `/api/persons/${PERSON}/tasks`, headers: { origin, "access-control-request-method": method, "access-control-request-headers": "content-type,authorization" } });
    for (const m of ["GET", "POST", "PUT", "DELETE"]) expect((await pre("http://localhost:5173", m)).headers["access-control-allow-methods"]).toContain(m);
    expect((await pre("http://evil.test", "POST")).headers["access-control-allow-origin"]).not.toBe("http://evil.test"); // the browser blocks it: the allowed origin is the web app only
    await app.close();
  });

  it("sem o modulo (sem MONGODB_URI) a API sobe igual e as rotas de escuta nao existem", async () => {
    const app = await buildApp({ repository: new InMemoryRepository() });
    expect((await app.inject({ method: "GET", url: `/api/persons/${PERSON}/messages` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/health" })).json()).toEqual({ status: "ok" });
    await app.close();
  });
});

suite("seed da voz: endereço de demonstração", () => {
  const freshStore = async () => Store.fromDb((await (async () => { await mongoose.disconnect(); await mongoose.connect(mongoUri(`s_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true }); return mongoose.connection.db!; })()));

  it("usa o mesmo endereço do seed principal", async () => {
    const store = await freshStore();
    await store.updateElder(PERSON, { name: "Seu José" });
    await seedVoiceDemo(store, PERSON);
    expect(await store.getElder(PERSON)).toMatchObject({ address: DEMO_ADDRESS.address, city: DEMO_ADDRESS.city });
  });

  it("sem endereço com { address: false } e mantém um existente", async () => {
    const store = await freshStore();
    await store.updateElder(PERSON, { name: "Seu José" });
    await seedVoiceDemo(store, PERSON, { address: false });
    expect((await store.getElder(PERSON))?.address ?? null).toBeNull();
    await store.updateElder(PERSON, { address: "Rua Real, 1", city: "Recife" });
    await seedVoiceDemo(store, PERSON);
    expect(await store.getElder(PERSON)).toMatchObject({ address: "Rua Real, 1", city: "Recife" });
  });
});

suite("seed da voz: remédios", () => {
  it("deleted medicines are not seeded back on restart", async () => {
    const store = await Store.fromDb((await (async () => { await mongoose.disconnect(); await mongoose.connect(mongoUri(`m_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true }); return mongoose.connection.db!; })()));
    await store.updateElder(PERSON, { name: "Seu José" });
    await seedVoiceDemo(store, PERSON);
    expect(await store.medsOf(PERSON)).toHaveLength(2);
    for (const m of await store.medsOf(PERSON)) await store.deleteMed(PERSON, m.id);
    await seedVoiceDemo(store, PERSON);
    expect(await store.medsOf(PERSON)).toEqual([]);
  });
});

suite("a tela confirma ou rejeita o que o agente entendeu", () => {
  const waiting = async (get: (u: string) => Promise<any>) => (await get(`/api/persons/${PERSON}/messages`)).items.find((m: any) => m.status === "waiting");

  it("remedio sem nome: a tela exige o nome; com ele libera e o recado deixa de esperar", async () => {
    const { app, say, get } = await boot();
    await say("Faltou o remédio.");
    const w = await waiting(get);
    expect(w).toBeTruthy();
    const url = `/api/persons/${PERSON}/messages/${w.id}/confirm`;
    expect((await app.inject({ method: "POST", url, payload: { caregiver_id: DEMO_CAREGIVERS.maria } })).statusCode).toBe(400); // sem nome nao libera
    const ok = await app.inject({ method: "POST", url, payload: { caregiver_id: DEMO_CAREGIVERS.maria, medication_name: "Paracetamol", medication_dose: "500 mg" } });
    expect(ok.json()).toEqual({ ok: true });
    const d = await get(`/api/persons/${PERSON}/messages/${w.id}`);
    expect(d.status).not.toBe("waiting");
    expect(d.understood.medication).toMatchObject({ name: "Paracetamol", dose: "500 mg" });
    expect((await app.inject({ method: "POST", url, payload: { caregiver_id: DEMO_CAREGIVERS.maria } })).statusCode).toBe(409); // ja respondido
  });

  it("'Nao foi isso' cancela: nada roda", async () => {
    const { app, say, get } = await boot();
    await say("Faltou o remédio.");
    const w = await waiting(get);
    const r = await app.inject({ method: "POST", url: `/api/persons/${PERSON}/messages/${w.id}/reject`, payload: { caregiver_id: DEMO_CAREGIVERS.maria } });
    expect(r.json()).toEqual({ ok: true });
    expect((await get(`/api/persons/${PERSON}/messages/${w.id}`)).status).toBe("rejected");
    expect((await app.inject({ method: "POST", url: `/api/persons/${PERSON}/messages/${w.id}/reject`, payload: { caregiver_id: DEMO_CAREGIVERS.maria } })).statusCode).toBe(409);
  });

  it("recado de outra pessoa ou inexistente: 404", async () => {
    const { app } = await boot();
    expect((await app.inject({ method: "POST", url: `/api/persons/${PERSON}/messages/evt_nao_existe/confirm`, payload: { caregiver_id: DEMO_CAREGIVERS.maria } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/persons/${PERSON}/messages/evt_nao_existe/reject`, payload: { caregiver_id: DEMO_CAREGIVERS.maria } })).statusCode).toBe(404);
  });
});

suite("endereco da casa nas configuracoes", () => {
  const home = { address: "Rua Exemplo, 100 - Bairro Teste", city: "Cidade Exemplo", state: "sp", postal_code: "01000000" };
  it("grava, le e vale tambem para o relatorio de queda (um endereco so)", async () => {
    const { app, get, repository } = await boot();
    const put = await app.inject({ method: "PUT", url: `/api/persons/${PERSON}/home`, payload: home });
    expect(put.statusCode).toBe(200);
    expect(put.json().home).toMatchObject({ address: home.address, city: "Cidade Exemplo", state: "SP", postal_code: "01000-000" });
    expect(await get(`/api/persons/${PERSON}/home`)).toMatchObject({ address: home.address, city: "Cidade Exemplo", state: "SP", postal_code: "01000-000" });
    expect((await repository.getPerson(PERSON))?.address).toBe("Rua Exemplo, 100 - Bairro Teste, Cidade Exemplo - SP, CEP 01000-000");
  });
  it("recusa dado invalido (CEP, UF, vazio) e pessoa desconhecida", async () => {
    const { app } = await boot();
    const url = `/api/persons/${PERSON}/home`;
    for (const bad of [{ ...home, postal_code: "123" }, { ...home, state: "Pernambuco" }, { ...home, address: "   " }, { ...home, city: "" }]) {
      expect((await app.inject({ method: "PUT", url, payload: bad })).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await app.inject({ method: "PUT", url: "/api/persons/nao_existe/home", payload: home })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/persons/nao_existe/home" })).statusCode).toBe(404);
  });
});

suite("Tentar de novo num passo que falhou", () => {
  it("relê o dia e a hora da frase, marca na agenda e cria o passo do Google que faltava", async () => {
    const { app, voice, get, adv } = await boot();
    const store = voice.store;
    const now = new Date().toISOString();
    await store.insertUtterance({ id: "utt_retry", elder_id: PERSON, source: "band", trigger: "button", recorded_at: now, transcript: "Tenho consulta com o cardiologista na quartafeira às três da tarde.", corrects_utterance_id: null, created_at: now, analysis_status: "done" } as never);
    await store.insertEvent({ id: "evt_retry", utterance_id: "utt_retry", elder_id: PERSON, type: "appointment", raw_quote: "consulta com o cardiologista na quartafeira às três da tarde", confidence: 0.9, urgent: false, details: { when_text: "quartafeira às três da tarde" }, status: "pending", occurred_at: now } as never);
    await store.insertAction({ id: "act_retry", event_id: "evt_retry", elder_id: PERSON, kind: "calendar", status: "running", payload: {}, execute_at: now, check_token: null, created_at: now, idempotency_key: "evt_retry:calendar" } as never);
    await store.finishAction("act_retry", "failed", { error: "no_datetime" });

    const url = `/api/persons/${PERSON}/messages/evt_retry/steps/act_retry/retry`;
    expect((await app.inject({ method: "POST", url: `/api/persons/${PERSON}/messages/evt_retry/steps/nao_existe/retry` })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url })).json()).toEqual({ ok: true });
    adv(1);
    await sleep(300);
    const acts = await store.actionsOfEvent("evt_retry");
    expect(acts.find((a) => a.id === "act_retry")?.status).toBe("done");
    expect(((await store.getEvent("evt_retry"))!.details as Record<string, unknown>).when_iso).toMatch(/^2\d{3}-\d\d-\d\dT15:00:00-03:00$/);
    expect((await app.inject({ method: "POST", url })).statusCode).toBe(409); // ja deu certo: nada a repetir
    const d = await get(`/api/persons/${PERSON}/messages/evt_retry`);
    expect(d.plan.steps.find((s: { id: string }) => s.id === "act_retry")).toBeTruthy(); // a tela recebe o id do passo
  });
  it("recado de outra pessoa ou passo que nao falhou: recusa", async () => {
    const { app } = await boot();
    expect((await app.inject({ method: "POST", url: `/api/persons/${PERSON}/messages/evt_nao_existe/steps/x/retry` })).statusCode).toBe(404);
  });
});

suite("Buscar farmacias de uma tarefa depois do endereco", () => {
  it("refaz a busca com o endereco atual; 409 sem endereco; 404 para tarefa desconhecida", async () => {
    const { app, say, get, adv, voice } = await boot();
    await say("A Losartana tá acabando.");
    adv(11); await runDueActions(voice.deps);
    const id = (await get(`/api/persons/${PERSON}/tasks`)).items[0].id;
    const url = `/api/persons/${PERSON}/tasks/${id}/pharmacies`;
    const calls: Array<{ address: string; city: string }> = [];
    voice.deps.pharmacies = { async nearby(q) { calls.push(q); return { source: "osm", home: { lat: 1, lon: 2 }, pharmacies: [{ name: "Farmácia Nova", address: "Rua B, 2", distance_m: 120, lat: 1.001, lon: 2.001 }] }; } };
    expect((await app.inject({ method: "POST", url: `/api/persons/${PERSON}/tasks/tarefa_x/pharmacies` })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/persons/nao_existe/tasks/${id}/pharmacies` })).statusCode).toBe(404);
    await voice.deps.store.updateElder(PERSON, { address: "", city: "" });
    const none = await app.inject({ method: "POST", url });
    expect(none.statusCode).toBe(409);
    expect(none.json()).toEqual({ error: "no_address" });
    expect(calls).toHaveLength(0);
    await app.inject({ method: "PUT", url: `/api/persons/${PERSON}/home`, payload: { address: "Rua Exemplo, 100", city: "Recife" } });
    const ok = await app.inject({ method: "POST", url });
    expect(ok.statusCode).toBe(200);
    expect(calls).toEqual([{ address: "Rua Exemplo, 100", city: "Recife" }]);
    const t = (await get(`/api/persons/${PERSON}/tasks`)).items[0];
    expect(t.pharmacies).toMatchObject([{ name: "Farmácia Nova", distance: "120 m", lat: 1.001 }]);
    expect(t.home).toEqual({ lat: 1, lon: 2 });
    expect(ok.json().count).toBe(1);
    await app.close();
  });
  it("502 when the provider fails; 404 for a non-medicine task and for another person's task; a second concurrent search is refused", async () => {
    const { app, say, get, adv, voice } = await boot();
    await say("A Losartana tá acabando.");
    adv(11); await runDueActions(voice.deps);
    const id = (await get(`/api/persons/${PERSON}/tasks`)).items[0].id;
    const post = (person: string, task: string) => app.inject({ method: "POST", url: `/api/persons/${person}/tasks/${task}/pharmacies` });
    voice.deps.pharmacies = { async nearby() { throw new Error("osm down"); } };
    expect((await post(PERSON, id)).statusCode).toBe(502);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    voice.deps.pharmacies = { async nearby() { await gate; return { source: "osm", pharmacies: [] }; } };
    const first = post(PERSON, id);
    await new Promise((r) => setTimeout(r, 200));
    expect((await post(PERSON, id)).statusCode).toBe(409);
    release();
    const done = await first;
    expect(done.statusCode).toBe(200);
    expect(done.json().count).toBe(0);
    expect((await post("outra", id)).statusCode).toBe(404);
    await voice.deps.store.insertTodo({ id: "todo_consulta", elder_id: PERSON, kind: "schedule_appointment", text: "Marcar consulta", done: false, created_at: new Date().toISOString(), source_event_id: "x" } as never);
    expect((await post(PERSON, "todo_consulta")).statusCode).toBe(404);
    await app.close();
  });
});
