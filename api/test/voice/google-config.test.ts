import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll,  expect, it } from "vitest";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { buildDeps } from "../../src/voice/deps.js";
import { runDueActions } from "../../src/voice/engine.js";
import { explainGoogleError, GoogleApiError, parseServiceAccount, testGoogleConnection, type GoogleCalendar, type ServiceAccount } from "../../src/voice/google.js";
import { resolveGoogle } from "../../src/voice/google-config.js";
import { seal, unseal } from "../../src/voice/secrets.js";
import { DEMO_ELDER_ID } from "../../src/voice/store.js";
import { buildVoiceApp as buildApp, settle, useMongo, suite } from "./harness.js";

const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const SA = { type: "service_account", client_email: "nolie@proj.iam.gserviceaccount.com", private_key: privateKey, project_id: "proj" };
const SA_JSON = JSON.stringify(SA);
const SECRET = "uma-chave-forte-de-teste-com-32-caracteres!";

suite("criptografia das credenciais", () => {
  it("ida e volta; chave errada e adulteracao falham", () => {
    const sealed = seal({ a: 1, k: "segredo" }, SECRET);
    expect(JSON.stringify(sealed)).not.toContain("segredo");
    expect(unseal(sealed, SECRET)).toEqual({ a: 1, k: "segredo" });
    expect(() => unseal(sealed, "outra-chave-qualquer-bem-diferente")).toThrow();
    expect(() => unseal({ ...sealed, data: Buffer.from("adulterado").toString("base64") }, SECRET)).toThrow();
  });
  it("cada gravacao usa um IV novo", () => {
    expect(seal("x", SECRET).iv).not.toBe(seal("x", SECRET).iv);
  });
});

suite("validacao do JSON e erros explicados", () => {
  it("aceita conta de servico; rejeita o resto SEM repetir o conteudo", () => {
    expect(parseServiceAccount(SA_JSON).client_email).toBe(SA.client_email);
    expect(() => parseServiceAccount("{nao e json")).toThrow("invalid_json");
    expect(() => parseServiceAccount(JSON.stringify({ type: "authorized_user", client_email: "a", private_key: "k" }))).toThrow("not_a_service_account");
    expect(() => parseServiceAccount(JSON.stringify({ type: "service_account", client_email: "a", private_key: "nao-e-chave" }))).toThrow("not_a_service_account");
    try { parseServiceAccount(JSON.stringify({ ...SA, type: "x" })); } catch (e) { expect(String((e as Error).message)).not.toContain("PRIVATE KEY"); }
  });
  it("traduz cada falha do Google em causa e o que fazer", () => {
    const em = SA.client_email;
    expect(explainGoogleError(new Error("invalid_json")).code).toBe("invalid_json");
    expect(explainGoogleError(new Error("google_token_http_400")).code).toBe("invalid_key");
    expect(explainGoogleError(new GoogleApiError(403, "accessNotConfigured", "x"), em).code).toBe("api_disabled");
    expect(explainGoogleError(new GoogleApiError(404, "notFound", "x"), em)).toMatchObject({ code: "calendar_not_found" });
    expect(explainGoogleError(new GoogleApiError(404, "notFound", "x"), em).hint).toContain(em);
    expect(explainGoogleError(new GoogleApiError(403, "forbidden", "x"), em).code).toBe("no_write_permission");
    expect(explainGoogleError(new GoogleApiError(403, "insufficientPermissions", "scopes")).code).toBe("scope");
    expect(explainGoogleError(new Error("fetch failed")).code).toBe("network");
    expect(explainGoogleError(new Error("???")).code).toBe("unknown");
  });
  it("o teste de conexao acha a agenda, cria e APAGA um evento de teste", async () => {
    const calls: string[] = [];
    const g: GoogleCalendar = {
      async getCalendar(id) { calls.push(`get:${id}`); return { summary: "Família" }; },
      async createEvent(e) { calls.push(`create:${e.summary}:${e.startIso.slice(0, 10)}`); return { id: "t1", htmlLink: "" }; },
      async deleteEvent(_c, id) { calls.push(`delete:${id}`); },
    };
    const r = await testGoogleConnection(g, "cal1", () => new Date("2026-11-15T12:00:00Z"));
    expect(r).toEqual({ calendar_summary: "Família", wrote_and_removed_test_event: true });
    expect(calls).toEqual(["get:cal1", "create:Teste Nolie (pode ignorar):2026-11-16", "delete:t1"]);
    const noDelete: GoogleCalendar = { ...g, async deleteEvent() { throw new Error("x"); } };
    expect((await testGoogleConnection(noDelete, "cal1")).wrote_and_removed_test_event).toBe(false);
  });
});

function fakeClient(opts: { calendarError?: Error; log?: any[] } = {}): GoogleCalendar {
  return {
    async getCalendar() { if (opts.calendarError) throw opts.calendarError; return { summary: "Agenda da Família" }; },
    async createEvent(e) { opts.log?.push(e); return { id: "ev1", htmlLink: "https://calendar.google.com/ev1" }; },
    async deleteEvent() {},
  };
}

async function setup(o: { secret?: string; factory?: (a: ServiceAccount) => GoogleCalendar } = {}) {
  let clock = new Date("2026-11-15T17:00:00Z");
  const store = await h.fresh();
  const sent: Array<{ to: string; text: string }> = [];
  const accounts: ServiceAccount[] = [];
  const factory = (a: ServiceAccount) => { accounts.push(a); return (o.factory ?? (() => fakeClient()))(a); };
  const cfg = loadConfig({ OSM: "0", ...(o.secret === undefined ? {} : { APP_SECRET: o.secret }) });
  const { app, deps } = buildApp({ cfg, store, now: () => clock, notifier: { async send(to, t) { sent.push({ to: to.name, text: t }); return { ok: true }; } }, googleFactory: factory });
  const url = (p = "") => `/api/voice/v1/elders/${DEMO_ELDER_ID}/integrations/google${p}`;
  return { app, deps, store, sent, accounts, url, cfg, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); } };
}

suite("rotas: configurar o Google Agenda pela tela", () => {
  it("status inicial: nao configurado; sabe se pode guardar (APP_SECRET)", async () => {
    const a = await setup();
    expect((await a.app.inject({ method: "GET", url: a.url() })).json()).toMatchObject({ configured: false, source: null, can_store: false });
    const b = await setup({ secret: SECRET });
    expect((await b.app.inject({ method: "GET", url: b.url() })).json()).toMatchObject({ configured: false, can_store: true });
  });

  it("testar: JSON invalido e conta de servico errada dao dica clara (sem eco da chave)", async () => {
    const { app, url } = await setup();
    const bad = (await app.inject({ method: "POST", url: url("/test"), payload: { service_account_json: "{lixo", calendar_id: "abc@group.calendar.google.com" } })).json();
    expect(bad).toMatchObject({ ok: false, code: "invalid_json" });
    const notSa = (await app.inject({ method: "POST", url: url("/test"), payload: { service_account_json: JSON.stringify({ type: "authorized_user" }), calendar_id: "abc" } })).json();
    expect(notSa.code).toBe("not_a_service_account");
    const none = await app.inject({ method: "POST", url: url("/test"), payload: {} });
    expect(none.statusCode).toBe(400);
    expect(none.json().code).toBe("not_configured");
  });

  it("testar: sucesso mostra o nome da agenda; falha 404 diz para compartilhar com o e-mail da conta", async () => {
    const ok = await setup();
    const r = (await ok.app.inject({ method: "POST", url: ok.url("/test"), payload: { service_account_json: SA_JSON, calendar_id: "fam@group.calendar.google.com" } })).json();
    expect(r).toMatchObject({ ok: true, calendar_summary: "Agenda da Família", wrote_and_removed_test_event: true, client_email: SA.client_email });
    expect(JSON.stringify(r)).not.toContain("PRIVATE KEY");
    const nf = await setup({ factory: () => fakeClient({ calendarError: new GoogleApiError(404, "notFound", "Not Found") }) });
    const r2 = (await nf.app.inject({ method: "POST", url: nf.url("/test"), payload: { service_account_json: SA_JSON, calendar_id: "errado" } })).json();
    expect(r2).toMatchObject({ ok: false, code: "calendar_not_found" });
    expect(r2.hint).toContain(SA.client_email);
  });

  it("salvar SEM APP_SECRET: recusa e explica como gerar", async () => {
    const { app, url } = await setup();
    const r = await app.inject({ method: "PUT", url: url(), payload: { service_account_json: SA_JSON, calendar_id: "fam@group.calendar.google.com" } });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ ok: false, code: "app_secret_missing" });
    expect(r.json().hint).toContain("openssl rand -base64 32");
  });

  it("salvar: so salva se o teste passar; a chave fica CRIPTOGRAFADA e nunca volta", async () => {
    const bad = await setup({ secret: SECRET, factory: () => fakeClient({ calendarError: new GoogleApiError(403, "forbidden", "x") }) });
    const rb = await bad.app.inject({ method: "PUT", url: bad.url(), payload: { service_account_json: SA_JSON, calendar_id: "c@group.calendar.google.com" } });
    expect(rb.statusCode).toBe(400);
    expect(rb.json().code).toBe("no_write_permission");
    expect(await bad.store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();

    const { app, store, url } = await setup({ secret: SECRET });
    expect((await app.inject({ method: "PUT", url: url(), payload: { service_account_json: SA_JSON } })).statusCode).toBe(400); // falta o ID
    const r = await app.inject({ method: "PUT", url: url(), payload: { service_account_json: SA_JSON, calendar_id: "fam@group.calendar.google.com" } });
    expect(r.json()).toMatchObject({ ok: true, configured: true, source: "ui", calendar_summary: "Agenda da Família", client_email: SA.client_email, calendar_id: "fam@group.calendar.google.com" });
    // nada legivel no banco
    const raw = JSON.stringify(await store.db.collection("voice_integrations").findOne({}));
    expect(raw).not.toContain("PRIVATE KEY");
    expect(raw).not.toContain(privateKey.slice(40, 120));
    expect(raw).toContain('"sealed"');
    // nada devolvido pela API
    for (const res of [await app.inject({ method: "GET", url: url() }), r]) expect(res.body).not.toMatch(/PRIVATE KEY|private_key/);
  });

  it("depois de salvo: o agente passa a OFERECER o Google Agenda e o evento vai para a agenda configurada", async () => {
    const log: any[] = [];
    const { app, deps, sent, adv, url, accounts, store } = await setup({ secret: SECRET, factory: () => fakeClient({ log }) });
    const dash0 = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json();
    expect(dash0.capabilities.google_calendar).toBe(false);
    const before = (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Minha consulta ficou pra quinta às três." } })).json();
    expect(before.actions.map((a: any) => a.kind)).toEqual(["calendar", "whatsapp"]);

    await app.inject({ method: "PUT", url: url(), payload: { service_account_json: SA_JSON, calendar_id: "fam@group.calendar.google.com" } });
    const dash = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json();
    expect(dash.capabilities).toMatchObject({ google_calendar: true, google_source: "ui" });
    log.length = 0;
    const b = (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Minha consulta ficou pra sexta às quatro." } })).json();
    expect(b.actions.map((a: any) => a.kind)).toEqual(["calendar", "google_calendar", "whatsapp"]);
    adv(11); await runDueActions(deps); await settle(store);
    const evento = log.at(-1);
    expect(evento.calendarId).toBe("fam@group.calendar.google.com");
    expect(evento.startIso).toBe("2026-11-20T16:00:00-03:00");
    expect(accounts.some((a) => a.client_email === SA.client_email && a.private_key === privateKey)).toBe(true); // a credencial foi aberta de verdade
    expect(sent.find((s) => s.text.includes("sexta") || s.text.includes("Sex"))?.text).toContain("Google Agenda: criado\nhttps://calendar.google.com/ev1");
  });

  it("outro PROCESSO (worker) com o mesmo APP_SECRET le a credencial do banco; com outro segredo, nao", async () => {
    const { store } = await setup({ secret: SECRET });
    const a = await setup({ secret: SECRET });
    await a.app.inject({ method: "PUT", url: a.url(), payload: { service_account_json: SA_JSON, calendar_id: "fam@group.calendar.google.com" } });
    // "worker": outra conexao ao MESMO banco
    const store2 = await h.second(a.store);
    const seen: ServiceAccount[] = [];
    const mk = (secret: string) => buildDeps({ cfg: loadConfig({ OSM: "0", APP_SECRET: secret }), store: store2, googleFactory: (acc) => { seen.push(acc); return fakeClient(); } }).deps;
    const elder = (await store2.getElder(DEMO_ELDER_ID))!;
    const ok = await resolveGoogle(mk(SECRET), elder);
    expect(ok).toMatchObject({ source: "ui", calendarId: "fam@group.calendar.google.com", clientEmail: SA.client_email });
    expect(seen).toHaveLength(1);
    await resolveGoogle(mk(SECRET), elder); // cache por deps: nao recria a cada chamada
    const wrong = await resolveGoogle(mk("um-segredo-totalmente-diferente-123456"), elder);
    expect(wrong).toBeNull();
    void store;
  });

  it("APP_SECRET errado no servidor: avisa 'salva mas nao consigo abrir' e nao oferece Google", async () => {
    const a = await setup({ secret: SECRET });
    await a.app.inject({ method: "PUT", url: a.url(), payload: { service_account_json: SA_JSON, calendar_id: "fam@group.calendar.google.com" } });
    const { app } = buildApp({ cfg: loadConfig({ OSM: "0", APP_SECRET: "outro-segredo-forte-com-mais-de-16-caracteres" }), store: a.store });
    const st = (await app.inject({ method: "GET", url: a.url() })).json();
    expect(st).toMatchObject({ configured: false, saved_but_unreadable: true });
  });

  it("desconectar remove a credencial", async () => {
    const { app, url, store } = await setup({ secret: SECRET });
    await app.inject({ method: "PUT", url: url(), payload: { service_account_json: SA_JSON, calendar_id: "fam@group.calendar.google.com" } });
    expect((await app.inject({ method: "DELETE", url: url() })).statusCode).toBe(200);
    expect(await store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();
    expect((await app.inject({ method: "GET", url: url() })).json().configured).toBe(false);
    expect((await app.inject({ method: "DELETE", url: url() })).statusCode).toBe(404);
  });

  it("idoso inexistente => 404", async () => {
    const { app } = await setup({ secret: SECRET });
    expect((await app.inject({ method: "GET", url: "/api/voice/v1/elders/nao/integrations/google" })).statusCode).toBe(404);
  });
});

suite("modo avaliador (ONBOARDING_REQUIRED=1)", () => {
  it("a agenda do servidor (.env, GOOGLE_CALENDAR_ID) nunca vale para um Seu José de demonstração", async () => {
    const store = await h.fresh();
    const elder = (await store.getElder(DEMO_ELDER_ID))!;
    const cfg = loadConfig({ OSM: "0", GOOGLE_CALENDAR_ID: "equipe@group.calendar.google.com" });
    const server = buildDeps({ cfg, store, google: fakeClient() }).deps;
    expect(await resolveGoogle(server, elder)).toMatchObject({ source: "env", calendarId: "equipe@group.calendar.google.com" });
    const evaluator = buildDeps({ cfg, store, google: fakeClient(), evaluatorMode: true }).deps;
    expect(await resolveGoogle(evaluator, elder)).toBeNull();
    expect(await resolveGoogle(evaluator, { ...elder, google_calendar_id: "equipe@group.calendar.google.com" })).toBeNull();
  });
});
