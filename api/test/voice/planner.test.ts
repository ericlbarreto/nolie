import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll,  expect, it } from "vitest";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { runDueActions } from "../../src/voice/engine.js";
import { loadServiceAccount, makeGoogleCalendar, type GoogleCalendar } from "../../src/voice/google.js";
import { finalizePlan, makeAgentPlanner, makePlanner, rulesPlan, type PlanInput, type Planner } from "../../src/voice/planner.js";
import type { Notifier, PriceProvider } from "../../src/voice/providers.js";
import { DEMO_ELDER_ID } from "../../src/voice/store.js";
import { type Doctor, type ToolContext } from "../../src/voice/tools.js";
import { buildVoiceApp as buildApp, all, one, settle, useMongo, suite } from "./harness.js";

const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());

const DOC: Doctor = { id: "doc_1", name: "Dra. Lúcia", specialty: "dermatologista", phone: "+5511999990001" };
const ctx = (o: Partial<ToolContext> = {}): ToolContext => ({ googleCalendar: false, doctors: [], autonomy: { family_messages: "auto", third_party: "confirm" }, hasContacts: true, dateResolved: true, ...o });
const input = (type: PlanInput["type"], c: ToolContext = ctx(), quote = "x", hold = false): PlanInput => ({ type, quote, confidence: 0.9, hold, ctx: c });
const tools = (p: { steps: Array<{ tool: string }> }) => p.steps.map((s) => s.tool);

suite("catalogo e plano de regras: so o que esta disponivel", () => {
  it("padroes por tipo, sem Google e sem medico configurados", () => {
    expect(tools(rulesPlan(input("medication_out")))).toEqual(["price_quote", "todo", "whatsapp"]);
    expect(tools(rulesPlan(input("medication_missed")))).toEqual(["whatsapp"]);
    expect(tools(rulesPlan(input("exam_to_schedule", ctx({ dateResolved: false }))))).toEqual(["todo", "reminder", "whatsapp"]); // exame sem dia e hora: tarefa + lembrete
    expect(tools(rulesPlan(input("exam_to_schedule")))).toEqual(["calendar", "whatsapp"]); // com dia e hora: vai para a agenda (e nao ha "marcar" a fazer)
    expect(tools(rulesPlan(input("exam_to_schedule", ctx({ googleCalendar: true }))))).toEqual(["calendar", "google_calendar", "whatsapp"]);
    expect(tools(rulesPlan(input("appointment")))).toEqual(["calendar", "whatsapp"]); // sem Google Agenda configurado: nao aparece
    expect(tools(rulesPlan(input("appointment_to_schedule")))).toEqual(["todo", "reminder", "whatsapp"]); // sem medico: nao tenta contatar
  });
  it("o que vai para a agenda tambem vai ao Google quando conectado, mesmo que o agente tenha esquecido o passo", () => {
    const withGoogle = ctx({ googleCalendar: true });
    for (const type of ["appointment", "exam_to_schedule"] as const) {
      const p = finalizePlan(input(type, withGoogle), [{ tool: "calendar" }, { tool: "whatsapp" }], "agent");
      expect(tools(p)).toEqual(["calendar", "google_calendar", "whatsapp"]);
      expect(p.notes.join(" ")).toContain("Google Agenda acrescentado pelo sistema");
    }
    // sem Google conectado, ou sem agenda (exame sem hora), nada e acrescentado
    expect(tools(finalizePlan(input("appointment", ctx()), [{ tool: "calendar" }, { tool: "whatsapp" }], "agent"))).toEqual(["calendar", "whatsapp"]);
    expect(tools(finalizePlan(input("exam_to_schedule", ctx({ googleCalendar: true, dateResolved: false })), [{ tool: "todo" }, { tool: "whatsapp" }], "agent"))).toEqual(["todo", "whatsapp"]);
  });
  it("com Google Agenda e medico configurados, as ferramentas aparecem", () => {
    expect(tools(rulesPlan(input("appointment", ctx({ googleCalendar: true }))))).toEqual(["calendar", "google_calendar", "whatsapp"]);
    expect(tools(rulesPlan(input("appointment_to_schedule", ctx({ doctors: [DOC] }))))).toEqual(["todo", "reminder", "message_doctor", "whatsapp"]);
  });
  it("Google Agenda so se a data e hora forem conhecidas", () => {
    expect(tools(rulesPlan(input("appointment", ctx({ googleCalendar: true, dateResolved: false }))))).toEqual(["calendar", "whatsapp"]);
  });
  it("relato que nao gera acao nao tem plano", async () => {
    const p = await makePlanner(null)(input("pain"));
    expect(p.steps).toEqual([]);
  });
});

suite("validacao do plano: o CODIGO decide o que e permitido", () => {
  it("descarta ferramenta inventada, indisponivel ou que nao se aplica; sem repeticao; ordem canonica; whatsapp por ultimo", () => {
    const p = finalizePlan(input("medication_out"), [
      { tool: "whatsapp", reason: "avisar" }, { tool: "comprar_remedio", reason: "comprar" }, { tool: "google_calendar", reason: "agenda" },
      { tool: "price_quote", reason: "preco" }, { tool: "price_quote", reason: "de novo" }, { tool: "todo", reason: "tarefa" },
    ], "agent", "m");
    expect(tools(p)).toEqual(["price_quote", "todo", "whatsapp"]);
    expect(p.notes.join(" ")).toContain("comprar_remedio");
    expect(p.notes.join(" ")).toContain("google_calendar");
  });
  it("aviso a familia e obrigatorio para remedio: se o agente omitir, o sistema acrescenta", () => {
    const p = finalizePlan(input("medication_out"), [{ tool: "price_quote", reason: "preco" }], "agent");
    expect(tools(p)).toEqual(["price_quote", "whatsapp"]);
    expect(p.notes.join(" ")).toContain("obrigatório");
  });
  it("o agente pode decidir NAO fazer algo opcional (ex.: sem tarefa)", () => {
    const p = finalizePlan(input("medication_out"), [{ tool: "price_quote" }, { tool: "whatsapp" }], "agent");
    expect(tools(p)).toEqual(["price_quote", "whatsapp"]);
  });
  it("medico: usa o doctor_id do agente; senao a especialidade citada; senao o unico; ambiguo nao e contatado", () => {
    const d2: Doctor = { id: "doc_2", name: "Dr. Paulo", specialty: "cardiologista", phone: "+5511999990002" };
    const c2 = ctx({ doctors: [DOC, d2] });
    const doctorOf = (p: ReturnType<typeof finalizePlan>) => p.steps.find((s) => s.tool === "message_doctor")?.params?.doctor_id;
    expect(doctorOf(finalizePlan(input("appointment_to_schedule", c2), [{ tool: "message_doctor", doctor_id: "doc_2" }], "agent"))).toBe("doc_2");
    expect(doctorOf(finalizePlan(input("appointment_to_schedule", c2, "esqueci de marcar o dermatologista"), [{ tool: "message_doctor" }], "agent"))).toBe("doc_1");
    expect(doctorOf(finalizePlan(input("appointment_to_schedule", ctx({ doctors: [DOC] })), [{ tool: "message_doctor" }], "agent"))).toBe("doc_1");
    const amb = finalizePlan(input("appointment_to_schedule", c2, "preciso marcar o médico"), [{ tool: "message_doctor" }], "agent");
    expect(doctorOf(amb)).toBeUndefined();
    expect(amb.notes.join(" ")).toContain("médico ambíguo");
    expect(doctorOf(finalizePlan(input("appointment_to_schedule", c2), [{ tool: "message_doctor", doctor_id: "inventado" }], "agent"))).toBeUndefined();
  });
  it("stop_on_failure e preservado", () => {
    const p = finalizePlan(input("medication_out"), [{ tool: "price_quote", stop_on_failure: true }, { tool: "whatsapp" }], "agent");
    expect(p.steps[0]!.stop_on_failure).toBe(true);
  });
});

suite("agente (Claude) com fetch simulado; API real testada a parte", () => {
  const fake = (steps: unknown, capture?: { body?: any }) => (async (_u: string, init: any) => {
    if (capture) capture.body = JSON.parse(init.body);
    return new Response(JSON.stringify({ content: [{ type: "tool_use", input: { steps } }] }), { status: 200 });
  }) as unknown as typeof fetch;

  it("so enxerga as ferramentas disponiveis e nao recebe telefone nem nome do idoso", async () => {
    const cap: { body?: any } = {};
    const agent = makeAgentPlanner({ apiKey: "k", model: "m", fetchImpl: fake([{ tool: "todo", reason: "x" }], cap) });
    await agent(input("appointment_to_schedule", ctx({ doctors: [DOC] }), "esqueci de marcar o dermatologista"));
    const sent = JSON.parse(cap.body.messages[0].content);
    expect(sent.available_tools.map((t: any) => t.name)).toEqual(["todo", "reminder", "message_doctor", "whatsapp"]); // sem google_calendar
    expect(sent.configured.doctors).toEqual([{ doctor_id: "doc_1", specialty: "dermatologista" }]);
    expect(JSON.stringify(cap.body)).not.toMatch(/5511999990001|Lúcia|Seu José/);
    expect(cap.body.tool_choice).toEqual({ type: "tool", name: "submit_plan" });
    expect(cap.body.system).toMatch(/Nunca invente ferramenta/);
  });
  it("o plano do agente passa pela validacao (ferramenta indisponivel sumiu)", async () => {
    const agent = makeAgentPlanner({ apiKey: "k", model: "m", fetchImpl: fake([{ tool: "google_calendar", reason: "agenda" }, { tool: "calendar", reason: "registrar" }, { tool: "whatsapp", reason: "avisar" }]) });
    const p = await agent(input("appointment"));
    expect(p.source).toBe("agent");
    expect(tools(p)).toEqual(["calendar", "whatsapp"]);
  });
  it("agente fora do ar ou resposta invalida => plano de regras (reserva), registrado", async () => {
    const down = makeAgentPlanner({ apiKey: "k", model: "m", fetchImpl: (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch });
    const p = await makePlanner(down)(input("medication_out"));
    expect(p.source).toBe("rules_fallback");
    expect(tools(p)).toEqual(["price_quote", "todo", "whatsapp"]);
    expect(p.notes.join(" ")).toContain("agente indisponível");
    const bad = makeAgentPlanner({ apiKey: "k", model: "m", fetchImpl: fake("nao-e-lista") });
    expect((await makePlanner(bad)(input("medication_out"))).source).toBe("rules_fallback");
  });
  it("urgente e relato sem acao nem chamam o agente", async () => {
    let calls = 0;
    const agent: Planner = async () => { calls++; return { source: "agent", steps: [], notes: [] }; };
    await makePlanner(agent)(input("urgent"));
    await makePlanner(agent)(input("pain"));
    expect(calls).toBe(0);
  });
});

async function setup(o: { doctors?: Doctor[]; planner?: Planner; google?: GoogleCalendar | null; extra?: Record<string, string>; prices?: PriceProvider } = {}) {
  let clock = new Date("2026-11-15T17:00:00Z");
  const store = await h.fresh();
  for (const d of o.doctors ?? []) await store.addDoctor(DEMO_ELDER_ID, d);
  const sent: Array<{ to: string; text: string }> = [];
  const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true }; } };
  const { app, deps } = buildApp({ cfg: loadConfig({ OSM: "0", ...o.extra }), store, now: () => clock, notifier, planner: o.planner, google: o.google, prices: o.prices });
  const say = (text: string) => app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text } }).then((r) => r.json());
  return { app, deps, store, sent, say, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); } };
}

suite("politica de seguranca: mensagem a terceiro (medico) espera o cuidador", () => {
  it("marcar medico, com medico configurado: o passo fica retido; o 'Certo' do IDOSO nao o libera; o do CUIDADOR libera", async () => {
    const { app, deps, store, sent, say, adv } = await setup({ doctors: [DOC] });
    const b = await say("esqueci de marcar o dermatologista");
    expect(b.events[0].type).toBe("appointment_to_schedule");
    const byKind = Object.fromEntries(b.actions.map((a: any) => [a.kind, a.status]));
    expect(byKind).toMatchObject({ todo: "pending", reminder: "pending", message_doctor: "needs_confirmation", whatsapp: "pending" });
    expect(b.needs_confirmation).toBe(false); // o relato em si esta claro; so o contato externo espera

    await runDueActions(deps); // pedido ao cuidador sai ja (checker_request)
    const pedido = sent.find((s) => s.text.includes("Se você confirmar, eu vou:"))!;
    expect(pedido.text).toContain("preciso da sua confirmação para uma ação");
    expect(pedido.text).not.toContain("não tenho certeza");
    expect(pedido.text).toContain("enviar WhatsApp para Dra. Lúcia");
    expect(pedido.text).toContain("Quais horários estão disponíveis?");
    expect(sent.some((s) => s.to === "Dra. Lúcia")).toBe(false); // nada foi ao medico

    adv(11); await runDueActions(deps);
    const familia = sent.find((s) => s.text.includes("lembrou que precisa marcar consulta médica"))!;
    expect(familia.text).toContain("Mensagem ao médico: aguardando a confirmação do cuidador.");

    // "Certo" do idoso (relogio): NAO libera o contato com terceiro
    await app.inject({ method: "POST", url: `/api/voice/v1/events/${b.events[0].id}/confirm` });
    await settle(store);
    expect(sent.some((s) => s.to === "Dra. Lúcia")).toBe(false);
    expect((await one(store, "actions", { kind: "message_doctor" }))!.status).toBe("needs_confirmation");

    // o cuidador confirma pelo link: agora vai
    const token = pedido.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;
    expect((await app.inject({ method: "GET", url: `/api/voice/c/${token}` })).body).toContain("enviar WhatsApp para Dra. Lúcia");
    await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/confirm` });
    await settle(store);
    const paraMedico = sent.find((s) => s.to === "Dra. Lúcia")!;
    expect(paraMedico.text).toContain("em nome da família de Seu José");
    expect(paraMedico.text).toContain("consulta de dermatologista");
    expect(paraMedico.text).not.toContain("esqueci de marcar"); // nada do que ele disse, nenhum dado de saude
  });

  it("autonomia third_party=auto: a mensagem ao medico sai sem confirmar", async () => {
    const { app, deps, sent, say, adv, store } = await setup({ doctors: [DOC] });
    expect((await app.inject({ method: "PUT", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/settings`, payload: { autonomy: { third_party: "auto" } } })).statusCode).toBe(200);
    const b = await say("preciso marcar o dermatologista");
    expect(b.actions.find((a: any) => a.kind === "message_doctor").status).toBe("pending");
    adv(11); await runDueActions(deps);
    expect(sent.some((s) => s.to === "Dra. Lúcia")).toBe(true);
    const fam = sent.find((s) => s.text.includes("lembrou que precisa marcar"))!;
    expect(fam.text).toContain("Enviei mensagem a Dra. Lúcia pedindo horários.");
    expect(await store.count("actions", { kind: "checker_request" })).toBe(0);
  });

  it("autonomia family_messages=confirm: ate o aviso a familia espera o cuidador", async () => {
    const { app, say } = await setup();
    await app.inject({ method: "PUT", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/settings`, payload: { autonomy: { family_messages: "confirm" } } });
    const b = await say("Esqueci de tomar o remédio da pressão.");
    expect(b.actions.find((a: any) => a.kind === "whatsapp").status).toBe("needs_confirmation");
  });
});

suite("Google Agenda: so se configurado", () => {
  const fakeGoogle = (calls: unknown[], fail = false): GoogleCalendar => ({ async createEvent(e) { calls.push(e); if (fail) throw new Error("google_calendar_http_403"); return { id: "ev1", htmlLink: "https://calendar.google.com/ev1" }; }, async deleteEvent() {}, async getCalendar() { return { summary: "x" }; } });

  it("sem Google configurado: o plano nao tem o passo", async () => {
    const { say } = await setup();
    const b = await say("Minha consulta ficou pra quinta às três.");
    expect(b.actions.map((a: any) => a.kind)).toEqual(["calendar", "whatsapp"]);
  });
  it("com Google: cria o evento e o aviso a familia traz o link", async () => {
    const calls: any[] = [];
    const { say, deps, adv, sent } = await setup({ google: fakeGoogle(calls), extra: { GOOGLE_CALENDAR_ID: "familia@group.calendar.google.com" } });
    const b = await say("Minha consulta ficou pra quinta às três.");
    expect(b.actions.map((a: any) => a.kind)).toEqual(["calendar", "google_calendar", "whatsapp"]);
    adv(11); await runDueActions(deps);
    expect(calls).toEqual([{ calendarId: "familia@group.calendar.google.com", summary: "Consulta - Seu José", startIso: "2026-11-19T15:00:00-03:00", description: "Criado pelo Nolie." }]);
    const msg = sent[0]!.text;
    expect(msg).toContain("tem consulta Qui 15h");
    expect(msg).toContain("Na agenda do Nolie: sim");
    expect(msg).toContain("Google Agenda: criado - https://calendar.google.com/ev1");
  });
  it("Google falhou: o resto segue e a mensagem avisa (se o passo nao e 'stop')", async () => {
    const { say, deps, adv, sent, store } = await setup({ google: fakeGoogle([], true), extra: { GOOGLE_CALENDAR_ID: "x@y" } });
    await say("Minha consulta ficou pra quinta às três.");
    adv(11); await runDueActions(deps);
    expect((await one(store, "actions", { kind: "google_calendar" }))!.status).toBe("failed");
    expect(sent[0]!.text).toContain("Google Agenda: não consegui criar o evento.");
  });
  it("sem data resolvida (consulta sem hora) nao oferece Google Agenda", async () => {
    const { say } = await setup({ google: fakeGoogle([]), extra: { GOOGLE_CALENDAR_ID: "x@y" } });
    const b = await say("Minha consulta é na quinta.");
    expect(b.actions.map((a: any) => a.kind)).not.toContain("google_calendar");
  });
});

suite("decisao do agente executada pelo worker", () => {
  it("o plano escolhido pelo agente vira as acoes (e fica guardado com os motivos)", async () => {
    const planner: Planner = async (i) => finalizePlan(i, [{ tool: "price_quote", reason: "ver quanto custa" }, { tool: "whatsapp", reason: "avisar a familia" }], "agent", "claude-teste");
    const { say, app, deps, adv } = await setup({ planner });
    const b = await say("O remédio da pressão tá acabando.");
    expect(b.actions.map((a: any) => a.kind)).toEqual(["price_quote", "whatsapp"]); // o agente decidiu nao criar tarefa
    adv(11); await runDueActions(deps);
    const d = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json();
    const ev = d.events_today[0];
    expect(ev.plan).toMatchObject({ source: "agent", model: "claude-teste" });
    expect(ev.plan.steps.map((s: any) => s.reason)).toEqual(["ver quanto custa", "avisar a familia"]);
    expect(ev.actions.map((a: any) => a.reason)).toEqual(["ver quanto custa", "avisar a familia"]);
    expect(d.capabilities).toMatchObject({ google_calendar: false, doctors: [], autonomy: { third_party: "confirm" } });
  });
  it("stop_on_failure: se a busca falhar, o agente mandou parar (os passos seguintes sao cancelados)", async () => {
    const planner: Planner = async (i) => finalizePlan(i, [{ tool: "price_quote", stop_on_failure: true }, { tool: "whatsapp" }], "agent");
    const prices: PriceProvider = { async search() { throw new Error("sem preco"); } };
    const bad = { async nearby() { throw new Error("osm fora"); } };
    let clock = new Date("2026-11-15T17:00:00Z");
    const store = await h.fresh();
    const sent: any[] = [];
    const { app, deps } = buildApp({ cfg: loadConfig({ OSM: "0" }), store, now: () => clock, notifier: { async send(to, t) { sent.push(t); return { ok: true }; } }, planner, prices, pharmacies: bad });
    await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "O remédio da pressão tá acabando." } });
    clock = new Date(clock.getTime() + 11_000); await runDueActions(deps);
    expect((await all(store, "actions")).map((a) => `${a.kind}:${a.status}`)).toEqual(["price_quote:failed", "whatsapp:cancelled"]);
    expect(sent).toHaveLength(0);
  });
  it("sem stop_on_failure, 'se nao achar o preco, tudo bem': o aviso segue", async () => {
    const prices: PriceProvider = { async search() { throw new Error("sem preco"); } };
    const { say, deps, adv, sent } = await setup({ prices });
    await say("O remédio da pressão tá acabando.");
    adv(11); await runDueActions(deps);
    expect(sent.some((s) => s.text.includes("Não consegui buscar ofertas de preço agora."))).toBe(true);
  });
});

suite("configuracao do agente (API)", () => {
  it("cadastra e remove medico; telefone limpo; valida", async () => {
    const { app } = await setup();
    const add = await app.inject({ method: "POST", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/doctors`, payload: { name: "Dr. Paulo", specialty: "cardiologista", phone: "+55 (11) 99999-0002" } });
    expect(add.json()).toMatchObject({ name: "Dr. Paulo", specialty: "cardiologista", phone: "+5511999990002" });
    expect((await app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/doctors` })).json()).toHaveLength(1);
    expect((await app.inject({ method: "POST", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/doctors`, payload: { name: "", phone: "1" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "DELETE", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/doctors/${add.json().id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/doctors/nao_existe` })).statusCode).toBe(404);
  });
});

suite("cliente do Google Agenda (conta de servico)", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const account = { client_email: "nolie@proj.iam.gserviceaccount.com", private_key: privateKey };
  it("assina o JWT (RS256), troca por token, cria o evento no fuso de SP e reaproveita o token", async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const f = (async (url: string, init: any) => {
      calls.push({ url, init });
      if (url.includes("oauth2.googleapis.com")) return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
      return new Response(JSON.stringify({ id: "e1", htmlLink: "https://cal/e1" }), { status: 200 });
    }) as unknown as typeof fetch;
    const g = makeGoogleCalendar({ account, fetchImpl: f });
    const r = await g.createEvent({ calendarId: "fam@group.calendar.google.com", summary: "Consulta - Seu José", startIso: "2026-11-19T15:00:00-03:00" });
    expect(r).toEqual({ id: "e1", htmlLink: "https://cal/e1" });
    const form = new URLSearchParams(calls[0]!.init.body);
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [h64, c64, sig] = form.get("assertion")!.split(".");
    expect(JSON.parse(Buffer.from(h64!, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const claim = JSON.parse(Buffer.from(c64!, "base64url").toString());
    expect(claim).toMatchObject({ iss: account.client_email, scope: "https://www.googleapis.com/auth/calendar.events", aud: "https://oauth2.googleapis.com/token" });
    expect(sig!.length).toBeGreaterThan(100);
    expect(calls[1]!.url).toBe("https://www.googleapis.com/calendar/v3/calendars/fam%40group.calendar.google.com/events");
    expect(calls[1]!.init.headers.authorization).toBe("Bearer tok");
    const body = JSON.parse(calls[1]!.init.body);
    expect(body.start).toEqual({ dateTime: "2026-11-19T18:00:00.000Z", timeZone: "America/Sao_Paulo" });
    expect(body.end.dateTime).toBe("2026-11-19T19:00:00.000Z");
    await g.createEvent({ calendarId: "x", summary: "s", startIso: "2026-11-20T10:00:00-03:00" });
    expect(calls.filter((c) => c.url.includes("oauth2")).length).toBe(1); // token reaproveitado
  });
  it("getCalendar le o nome pela lista de eventos (escopo calendar.events) e deleteEvent apaga", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const f = (async (url: string, init: any) => {
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "t" }), { status: 200 });
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ summary: "Nolie" }), { status: 200 });
    }) as unknown as typeof fetch;
    const g = makeGoogleCalendar({ account, fetchImpl: f });
    expect(await g.getCalendar("c@group.calendar.google.com")).toEqual({ summary: "Nolie" });
    await g.deleteEvent("c@group.calendar.google.com", "ev9");
    const api = calls.filter((c) => c.url.includes("googleapis.com/calendar"));
    expect(api[0]!.url).toContain("/events?maxResults=1"); // nunca calendars.get (precisaria de escopo maior)
    expect(api[1]).toEqual({ url: "https://www.googleapis.com/calendar/v3/calendars/c%40group.calendar.google.com/events/ev9", method: "DELETE" });
  });
  it("carrega a conta de servico do JSON ou do arquivo; invalido => null", () => {
    expect(loadServiceAccount(JSON.stringify(account))?.client_email).toBe(account.client_email);
    expect(loadServiceAccount("/caminho/que/nao/existe.json")).toBeNull();
    expect(loadServiceAccount(undefined)).toBeNull();
    expect(loadServiceAccount("{\"client_email\":\"x\"}")).toBeNull();
  });
  it("erro da API vira excecao", async () => {
    const f = (async (url: string) => (url.includes("oauth2") ? new Response(JSON.stringify({ access_token: "t" }), { status: 200 }) : new Response("{}", { status: 403 }))) as unknown as typeof fetch;
    await expect(makeGoogleCalendar({ account, fetchImpl: f }).createEvent({ calendarId: "c", summary: "s", startIso: "2026-11-19T15:00:00-03:00" })).rejects.toThrow("google_calendar_http_403");
  });
});
