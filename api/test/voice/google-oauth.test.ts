import { afterAll, beforeAll,  expect, it } from "vitest";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { buildDeps } from "../../src/voice/deps.js";
import { runDueActions } from "../../src/voice/engine.js";
import { resolveGoogle } from "../../src/voice/google-config.js";
import { challengeOf, makeGoogleOAuth, newVerifier, SCOPES } from "../../src/voice/google-oauth.js";
import { registerLab } from "../../src/voice/lab.js";
import { DEMO_ELDER_ID } from "../../src/voice/store.js";
import { buildVoiceApp as buildApp, one, settle, useMongo, suite } from "./harness.js";

const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());

const SECRET = "uma-chave-forte-de-teste-com-32-caracteres!";
const REDIRECT = "http://localhost:4000/api/voice/oauth/google/callback";
const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.y`;

/** Google falso: endpoint de token, revogacao e API de agenda. Registra tudo o que o app mandou. */
function fakeGoogle(o: { email?: string; refresh?: string | null; badGrant?: boolean; scope?: string; existingCalendars?: Set<string> } = {}) {
  const calls: Array<{ url: string; method: string; body: string; auth?: string }> = [];
  const events: Array<{ calendar: string; summary: string }> = [];
  const created: string[] = [];
  const summaries = new Map<string, string>();
  const revoked: string[] = [];
  const email = o.email ?? "maria@gmail.com";
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (input: any, init: any = {}) => {
    const url = String(input);
    const body = String(init.body ?? "");
    const auth = init.headers?.authorization as string | undefined;
    calls.push({ url, method: init.method ?? "GET", body, auth });
    if (url === "https://oauth2.googleapis.com/token") {
      const p = new URLSearchParams(body);
      if (p.get("grant_type") === "authorization_code") {
        if (p.get("code") === "bad") return json({ error: "invalid_grant" }, 400);
        return json({ access_token: "AT1", expires_in: 3600, scope: o.scope ?? "openid email https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.events", id_token: idToken(email), ...(o.refresh === null ? {} : { refresh_token: o.refresh ?? "RT-secreto-123" }) });
      }
      if (o.badGrant) return json({ error: "invalid_grant" }, 400);
      return json({ access_token: "AT-renovado", expires_in: 3600 });
    }
    if (url === "https://oauth2.googleapis.com/revoke") { revoked.push(new URLSearchParams(body).get("token")!); return json({}); }
    if (url === "https://www.googleapis.com/calendar/v3/calendars" && init.method === "POST") {
      const id = `cal${created.length + 1}@group.calendar.google.com`;
      created.push(id); summaries.set(id, JSON.parse(body).summary);
      return json({ id, summary: JSON.parse(body).summary });
    }
    const m = url.match(/\/calendars\/([^/]+)\/events(?:\/([^/?]+))?/);
    if (m) {
      const cal = decodeURIComponent(m[1]!);
      if (init.method === "POST") { events.push({ calendar: cal, summary: JSON.parse(body).summary }); return json({ id: "ev" + events.length, htmlLink: "https://calendar.google.com/ev" + events.length }); }
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      if (cal !== "primary" && !created.includes(cal) && !o.existingCalendars?.has(cal)) return json({ error: { code: 404, message: "Not Found", errors: [{ reason: "notFound" }] } }, 404);
      return json({ summary: cal === "primary" ? email : created.includes(cal) ? summaries.get(cal) : "Nolie" });
    }
    return json({ error: { message: "rota inesperada " + url } }, 500);
  }) as typeof fetch;
  return { fetchImpl, calls, events, created, revoked, summaries };
}

async function setup(o: { secret?: string | null; oauth?: boolean; g?: ReturnType<typeof fakeGoogle>; store?: Awaited<ReturnType<typeof h.fresh>>; returnOrigins?: string[]; evaluatorMode?: boolean } = {}) {
  let clock = new Date("2026-11-15T17:00:00Z");
  const g = o.g ?? fakeGoogle();
  const store = o.store ?? (await h.fresh());
  const cfg = loadConfig({ OSM: "0", ...(o.secret === null ? {} : { APP_SECRET: o.secret ?? SECRET }) });
  const googleOAuth = o.oauth === false ? null : makeGoogleOAuth({ clientId: "cid.apps.googleusercontent.com", clientSecret: "csecret", redirectUri: REDIRECT, fetchImpl: g.fetchImpl });
  const sent: Array<{ to: string; text: string }> = [];
  const { app, deps } = buildApp({ cfg, store, now: () => clock, notifier: { async send(to, t) { sent.push({ to: to.name, text: t }); return { ok: true }; } }, googleOAuth, returnOrigins: o.returnOrigins, evaluatorMode: o.evaluatorMode });
  const url = (p = "") => `/api/voice/v1/elders/${DEMO_ELDER_ID}/integrations/google${p}`;
  const start = async (payload: Record<string, unknown> = {}) => (await app.inject({ method: "POST", url: url("/oauth/start"), payload })).json();
  const stateOf = (authUrl: string) => new URL(authUrl).searchParams.get("state")!;
  /** Simula o usuario aprovando no Google: devolve a resposta do callback. */
  const callback = (q: Record<string, string>) => app.inject({ method: "GET", url: "/api/voice/oauth/google/callback?" + new URLSearchParams(q).toString() });
  return { app, deps, store, g, cfg, sent, url, start, stateOf, callback, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); } };
}

suite("PKCE e endereco de autorizacao", () => {
  it("challenge segue o vetor da RFC 7636", () => {
    expect(challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(newVerifier()).not.toBe(newVerifier());
    expect(newVerifier().length).toBeGreaterThanOrEqual(43);
  });
  it("a URL pede o minimo: escopo do app, offline, consentimento, PKCE S256 e state", () => {
    const api = makeGoogleOAuth({ clientId: "cid", clientSecret: "s", redirectUri: REDIRECT });
    const u = new URL(api.authUrl({ mode: "app_calendar", state: "st1", challenge: "ch1" }));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const p = u.searchParams;
    expect(p.get("scope")).toBe(SCOPES.app_calendar.join(" "));
    expect(p.get("scope")).toContain("calendar.app.created");
    expect(p.get("scope")).not.toContain("calendar.events");
    expect(p.get("access_type")).toBe("offline");
    expect(p.get("prompt")).toBe("consent");
    expect(p.get("code_challenge_method")).toBe("S256");
    expect([p.get("state"), p.get("code_challenge"), p.get("redirect_uri"), p.get("response_type")]).toEqual(["st1", "ch1", REDIRECT, "code"]);
    expect(p.get("client_secret")).toBeNull();
    expect(new URL(api.authUrl({ mode: "primary", state: "s", challenge: "c" })).searchParams.get("scope")).toContain("auth/calendar.events");
  });
});

suite("troca de codigo e renovacao (Google falso)", () => {
  it("exchange envia o verifier, le o e-mail e devolve o refresh token", async () => {
    const g = fakeGoogle();
    const api = makeGoogleOAuth({ clientId: "cid", clientSecret: "sec", redirectUri: REDIRECT, fetchImpl: g.fetchImpl });
    const t = await api.exchange("code1", "VERIFIER");
    expect(t).toMatchObject({ refresh_token: "RT-secreto-123", email: "maria@gmail.com", access_token: "AT1" });
    const sent = new URLSearchParams(g.calls[0]!.body);
    expect(Object.fromEntries(sent)).toMatchObject({ grant_type: "authorization_code", code: "code1", code_verifier: "VERIFIER", redirect_uri: REDIRECT, client_id: "cid", client_secret: "sec" });
  });
  it("codigo invalido vira erro com codigo invalid_grant (sem o corpo)", async () => {
    const api = makeGoogleOAuth({ clientId: "c", clientSecret: "s", redirectUri: REDIRECT, fetchImpl: fakeGoogle().fetchImpl });
    await expect(api.exchange("bad", "v")).rejects.toMatchObject({ code: "invalid_grant" });
  });
  it("o cliente renova o token de acesso e reaproveita ate perto de vencer", async () => {
    const g = fakeGoogle();
    let t = new Date("2026-11-15T12:00:00Z");
    const api = makeGoogleOAuth({ clientId: "c", clientSecret: "s", redirectUri: REDIRECT, fetchImpl: g.fetchImpl, now: () => t });
    const cl = api.clientFor("RT-x");
    await cl.getCalendar("primary"); await cl.getCalendar("primary");
    expect(g.calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(1);
    expect(g.calls.find((c) => c.url.includes("/events"))?.auth).toBe("Bearer AT-renovado");
    t = new Date(t.getTime() + 3600_000);
    await cl.getCalendar("primary");
    expect(g.calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(2);
  });
  it("refresh token revogado: invalid_grant aparece como 'reauthorize'", async () => {
    const api = makeGoogleOAuth({ clientId: "c", clientSecret: "s", redirectUri: REDIRECT, fetchImpl: fakeGoogle({ badGrant: true }).fetchImpl });
    await expect(api.clientFor("RT").getCalendar("primary")).rejects.toMatchObject({ code: "invalid_grant" });
  });
});

suite("rotas: iniciar a conexao", () => {
  it("status avisa se o login Google esta disponivel e qual redirect cadastrar", async () => {
    const a = await setup({ oauth: false });
    expect((await a.app.inject({ method: "GET", url: a.url() })).json()).toMatchObject({ oauth_available: false, redirect_uri: REDIRECT });
    const b = await setup();
    expect((await b.app.inject({ method: "GET", url: b.url() })).json()).toMatchObject({ oauth_available: true });
  });
  it("sem cliente OAuth cadastrado: explica o que fazer; sem APP_SECRET: idem", async () => {
    const a = await setup({ oauth: false });
    const r = await a.app.inject({ method: "POST", url: a.url("/oauth/start"), payload: {} });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ ok: false, code: "oauth_not_configured", redirect_uri: REDIRECT });
    const b = await setup({ secret: null });
    const r2 = await b.app.inject({ method: "POST", url: b.url("/oauth/start"), payload: {} });
    expect(r2.json()).toMatchObject({ ok: false, code: "app_secret_missing" });
  });
  it("devolve a URL do Google e grava o state (uso unico) com o verifier; idoso inexistente => 404", async () => {
    const a = await setup();
    const r = await a.start({ mode: "app_calendar" });
    expect(r.ok).toBe(true);
    const u = new URL(r.url);
    expect(u.searchParams.get("scope")).toContain("calendar.app.created");
    const st = await a.store.db.collection("voice_oauth_states").findOne({ _id: u.searchParams.get("state") as any });
    expect(st).toBeTruthy();
    expect(challengeOf(String(st!.verifier))).toBe(u.searchParams.get("code_challenge"));
    expect(JSON.stringify(r)).not.toContain(String(st!.verifier)); // o verifier nunca sai do servidor
    expect((await a.app.inject({ method: "POST", url: "/api/voice/v1/elders/nao/integrations/google/oauth/start", payload: {} })).statusCode).toBe(404);
    expect((await a.app.inject({ method: "POST", url: a.url("/oauth/start"), payload: { mode: "tudo" } })).statusCode).toBeGreaterThanOrEqual(400);
  });
});

suite("rotas: retorno do Google (callback)", () => {
  it("caminho feliz: cria a agenda 'Nolie', testa, guarda o refresh token CRIPTOGRAFADO e volta para a tela", async () => {
    const a = await setup();
    const { url } = await a.start();
    const r = await a.callback({ code: "ok", state: a.stateOf(url) });
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe(`/voice-lab/conectar-google?elder=${DEMO_ELDER_ID}&google=connected`);
    expect(a.g.created).toHaveLength(1);
    expect(a.g.events).toEqual([{ calendar: a.g.created[0], summary: "Teste Nolie (pode ignorar)" }]); // so a agenda do app foi tocada
    expect(a.g.calls.some((c) => c.url.includes("/calendars/primary"))).toBe(false);

    const rec = (await a.store.getGoogleIntegration(DEMO_ELDER_ID))!;
    expect(rec).toMatchObject({ mode: "oauth", oauth_mode: "app_calendar", account_email: "maria@gmail.com", calendar_id: a.g.created[0], calendar_summary: "Nolie – Seu José" });
    const raw = JSON.stringify(await a.store.db.collection("voice_integrations").findOne({}));
    expect(raw).not.toContain("RT-secreto-123");
    expect(raw).toContain('"sealed"');
    const st = (await a.app.inject({ method: "GET", url: a.url() })).json();
    expect(st).toMatchObject({ configured: true, mode: "oauth", account_email: "maria@gmail.com", oauth_mode: "app_calendar", calendar_summary: "Nolie – Seu José", needs_reconnect: false, connected_at: expect.any(String) });
    expect(JSON.stringify(st)).not.toMatch(/RT-secreto|refresh/);
  });

  it("o state vale UMA vez: repetir o mesmo retorno e recusado", async () => {
    const a = await setup();
    const s = a.stateOf((await a.start()).url);
    expect((await a.callback({ code: "ok", state: s })).statusCode).toBe(302);
    const again = await a.callback({ code: "ok", state: s });
    expect(again.statusCode).toBe(400);
    expect(again.body).toContain("Link expirado ou inválido");
    expect(a.g.created).toHaveLength(1);
  });

  it("state inventado, ausente ou vencido (>10 min) e recusado sem chamar o Google", async () => {
    const a = await setup();
    expect((await a.callback({ code: "ok", state: "inventado" })).statusCode).toBe(400);
    expect((await a.callback({ code: "ok" })).statusCode).toBe(400);
    const s = a.stateOf((await a.start()).url);
    a.adv(11 * 60);
    expect((await a.callback({ code: "ok", state: s })).statusCode).toBe(400);
    expect(a.g.calls).toHaveLength(0);
    expect(await a.store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();
  });

  it("o usuario cancelou: volta com 'denied' e nada e salvo", async () => {
    const a = await setup();
    const s = a.stateOf((await a.start()).url);
    const r = await a.callback({ error: "access_denied", state: s });
    expect(r.headers.location).toBe(`/voice-lab/conectar-google?elder=${DEMO_ELDER_ID}&google=denied`);
    expect(await a.store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();
  });

  it("Google nao devolveu refresh token: erro claro, nada salvo", async () => {
    const a = await setup({ g: fakeGoogle({ refresh: null }) });
    const r = await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    expect(r.headers.location).toContain("google=error&code=no_refresh_token");
    expect(await a.store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();
  });

  it("codigo recusado pelo Google: volta com erro 'reauthorize' e nada salvo", async () => {
    const a = await setup();
    const r = await a.callback({ code: "bad", state: a.stateOf((await a.start()).url) });
    expect(r.headers.location).toContain("google=error&code=reauthorize");
    expect(await a.store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();
  });

  it("return_to: aceita so caminho local; endereco externo cai na tela padrao", async () => {
    const a = await setup();
    for (const [rt, esperado] of [["/painel", "/painel"], ["https://evil.com/x", "/voice-lab/conectar-google"], ["//evil.com", "/voice-lab/conectar-google"], ["/a?b=1", "/voice-lab/conectar-google"], ["javascript:alert(1)", "/voice-lab/conectar-google"]]) {
      const r = await a.callback({ error: "access_denied", state: a.stateOf((await a.start({ return_to: rt })).url) });
      expect(r.headers.location).toBe(`${esperado}?elder=${DEMO_ELDER_ID}&google=denied`);
    }
  });

  it("return_to: a origem do app web configurada e aceita (volta para o front real); outras origens nao", async () => {
    const a = await setup({ returnOrigins: ["http://localhost:5173"] });
    const go = async (rt: string) => (await a.callback({ error: "access_denied", state: a.stateOf((await a.start({ return_to: rt })).url) })).headers.location;
    expect(await go("http://localhost:5173/agente")).toBe(`http://localhost:5173/agente?elder=${DEMO_ELDER_ID}&google=denied`);
    expect(await go("http://localhost:5174/agente")).toBe(`/voice-lab/conectar-google?elder=${DEMO_ELDER_ID}&google=denied`);
    expect(await go("http://localhost:5173.evil.com/agente")).toBe(`/voice-lab/conectar-google?elder=${DEMO_ELDER_ID}&google=denied`);
  });

  it("modo 'primary': escopo maior, usa a agenda principal e nao cria agenda nova", async () => {
    const a = await setup();
    const { url } = await a.start({ mode: "primary" });
    expect(new URL(url).searchParams.get("scope")).toContain("auth/calendar.events");
    expect((await a.callback({ code: "ok", state: a.stateOf(url) })).headers.location).toContain("google=connected");
    expect(a.g.created).toHaveLength(0);
    expect(a.g.events[0]!.calendar).toBe("primary");
    expect(await a.store.getGoogleIntegration(DEMO_ELDER_ID)).toMatchObject({ calendar_id: "primary", oauth_mode: "primary" });
  });

  it("modo avaliador: so a agenda propria do app; 'primary' e recusado antes de gravar qualquer state", async () => {
    const a = await setup({ evaluatorMode: true });
    const refused = await a.app.inject({ method: "POST", url: a.url("/oauth/start"), payload: { mode: "primary" } });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ ok: false, code: "mode_not_allowed" });
    expect(await a.store.count("oauth_states", {})).toBe(0);
    const { url } = await a.start({});
    expect(new URL(url).searchParams.get("scope")).not.toContain("calendar.events");
  });

  it("reconectar a MESMA conta reaproveita a agenda 'Nolie' (nao duplica); outra conta cria nova", async () => {
    const a = await setup();
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    expect(a.g.created).toHaveLength(1);
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    expect(a.g.created).toHaveLength(1);
    const b = await setup({ store: a.store, g: fakeGoogle({ email: "joao@gmail.com" }) });
    await b.callback({ code: "ok", state: b.stateOf((await b.start()).url) });
    expect(b.g.created).toHaveLength(1);
    expect((await a.store.getGoogleIntegration(DEMO_ELDER_ID))?.account_email).toBe("joao@gmail.com");
  });

  it("o usuario desmarcou a permissao da agenda na tela do Google: recusa com 'missing_permission' e nada e salvo", async () => {
    const a = await setup({ g: fakeGoogle({ scope: "openid email" }) });
    const r = await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    expect(r.headers.location).toContain("code=missing_permission");
    expect(await a.store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();
    expect(a.g.created).toHaveLength(0);
    // escopo do modo errado tambem nao vale: pediu agenda principal, so veio o escopo da agenda do app
    const b = await setup({ g: fakeGoogle({ scope: "openid email https://www.googleapis.com/auth/calendar.app.created" }) });
    expect((await b.callback({ code: "ok", state: b.stateOf((await b.start({ mode: "primary" })).url) })).headers.location).toContain("code=missing_permission");
  });

  it("falha ao criar a agenda: erro explicado e nada salvo", async () => {
    const g = fakeGoogle();
    const orig = g.fetchImpl;
    const bad = (async (i: any, init: any) => (String(i) === "https://www.googleapis.com/calendar/v3/calendars" && init?.method === "POST" ? new Response(JSON.stringify({ error: { message: "disabled", errors: [{ reason: "accessNotConfigured" }] } }), { status: 403 }) : orig(i, init))) as typeof fetch;
    const a = await setup({ g: { ...g, fetchImpl: bad } });
    const r = await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    expect(r.headers.location).toContain("code=api_disabled");
    expect(await a.store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();
  });
});

suite("usar a conta conectada", () => {
  it("o agente passa a oferecer o Google Agenda e o evento vai para a agenda 'Nolie' do usuario", async () => {
    const a = await setup();
    expect((await a.app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json().capabilities.google_calendar).toBe(false);
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    expect((await a.app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json().capabilities).toMatchObject({ google_calendar: true, google_source: "oauth" });
    a.g.events.length = 0;
    const b = (await a.app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Minha consulta ficou pra sexta às quatro." } })).json();
    expect(b.actions.map((x: any) => x.kind)).toEqual(["calendar", "google_calendar", "whatsapp"]);
    a.adv(11); await runDueActions(a.deps); await settle(a.store);
    expect(a.g.events).toEqual([{ calendar: a.g.created[0], summary: expect.stringContaining("") }]);
    expect(a.sent.find((s) => /sexta|Sex/.test(s.text))?.text).toContain("Google Agenda: criado\nhttps://calendar.google.com/ev");
  });

  it("outro PROCESSO (worker) com o mesmo APP_SECRET abre a autorizacao; com outro segredo, nao", async () => {
    const a = await setup();
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    const store2 = await h.second(a.store);
    const elder = (await store2.getElder(DEMO_ELDER_ID))!;
    const mk = (secret: string) => buildDeps({ cfg: loadConfig({ OSM: "0", APP_SECRET: secret }), store: store2, googleOAuth: makeGoogleOAuth({ clientId: "c", clientSecret: "s", redirectUri: REDIRECT, fetchImpl: a.g.fetchImpl }) }).deps;
    expect(await resolveGoogle(mk(SECRET), elder)).toMatchObject({ source: "oauth", calendarId: a.g.created[0], clientEmail: "maria@gmail.com" });
    expect(await resolveGoogle(mk("um-segredo-totalmente-diferente-123456"), elder)).toBeNull();
    // sem cliente OAuth no servidor (env removido) nao ha como renovar: nao oferece
    expect(await resolveGoogle(buildDeps({ cfg: loadConfig({ OSM: "0", APP_SECRET: SECRET }), store: store2, googleOAuth: null }).deps, elder)).toBeNull();
  });

  it("a conta conectada tem prioridade sobre a chave de conta de servico guardada antes", async () => {
    const a = await setup();
    const now = new Date().toISOString();
    const { seal } = await import("../../src/voice/secrets.js");
    await a.store.saveGoogleIntegration({ elder_id: DEMO_ELDER_ID, sealed: seal({ client_email: "sa@x", private_key: "PRIVATE KEY" }, SECRET), calendar_id: "antiga", client_email: "sa@x", calendar_summary: "Antiga", verified_at: now, updated_at: now });
    expect((await a.app.inject({ method: "GET", url: a.url() })).json()).toMatchObject({ mode: "service_account" });
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    expect((await a.app.inject({ method: "GET", url: a.url() })).json()).toMatchObject({ mode: "oauth", calendar_summary: "Nolie – Seu José" });
  });

  it("autorizacao revogada no Google: o passo falha com mensagem de reconectar e o resto segue", async () => {
    const a = await setup();
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    const revoked = fakeGoogle({ badGrant: true });
    const b = await setup({ store: a.store, g: revoked });
    const r = (await b.app.inject({ method: "POST", url: b.url("/test"), payload: {} })).json();
    expect(r).toMatchObject({ ok: false, code: "reauthorize" });
    expect(r.hint).toMatch(/Conecte a conta de novo/);
  });
});

suite("autorizacao expirada ou revogada (precisa reconectar)", () => {
  async function connected() {
    const a = await setup();
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    // o Google passa a recusar o refresh token (ex.: 7 dias em app de teste, ou revogado pelo usuario)
    const revoked = await setup({ store: a.store, g: fakeGoogle({ badGrant: true }) });
    return { a, revoked };
  }
  it("na primeira falha marca needs_reconnect, o agente PARA de oferecer o Google e o resto do plano segue", async () => {
    const { revoked: r } = await connected();
    const dash = async () => (await r.app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json();
    expect((await dash()).capabilities.google_calendar).toBe(true);
    const ing = (await r.app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Minha consulta ficou pra sexta às quatro." } })).json();
    expect(ing.actions.map((x: any) => x.kind)).toEqual(["calendar", "google_calendar", "whatsapp"]);
    r.adv(11); await runDueActions(r.deps); await settle(r.store);
    const acts = await r.store.db.collection("voice_actions").find({ kind: "google_calendar" }).toArray();
    expect(acts[0]!.status).toBe("failed");
    expect(String(acts[0]!.result?.error ?? acts[0]!.error ?? JSON.stringify(acts[0]))).toContain("google_reconnect_needed");
    expect(r.sent.some((s) => /sexta|Sex/.test(s.text))).toBe(true); // o aviso a familia saiu mesmo assim
    expect(await one(r.store, "appointments")).toBeTruthy(); // e a consulta ficou na agenda interna
    const st = (await r.app.inject({ method: "GET", url: r.url() })).json();
    expect(st).toMatchObject({ configured: false, mode: "oauth", needs_reconnect: true, account_email: "maria@gmail.com" });
    expect((await dash()).capabilities.google_calendar).toBe(false);
    const again = (await r.app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Minha consulta ficou pra sábado às quatro." } })).json();
    expect(again.actions.map((x: any) => x.kind)).toEqual(["calendar", "whatsapp"]);
  });
  it("o teste pelo botao tambem detecta e marca; depois, 'Testar' orienta a reconectar (e nao a colar chave)", async () => {
    const { revoked: r } = await connected();
    expect((await r.app.inject({ method: "POST", url: r.url("/test"), payload: {} })).json()).toMatchObject({ ok: false, code: "reauthorize" });
    expect((await r.app.inject({ method: "GET", url: r.url() })).json()).toMatchObject({ needs_reconnect: true });
    expect((await r.app.inject({ method: "POST", url: r.url("/test"), payload: {} })).json()).toMatchObject({ ok: false, code: "reauthorize" });
  });
  it("reconectar limpa o estado e o agente volta a oferecer o Google", async () => {
    const { a, revoked: r } = await connected();
    await r.app.inject({ method: "POST", url: r.url("/test"), payload: {} });
    expect((await a.store.getGoogleIntegration(DEMO_ELDER_ID))?.needs_reconnect).toBe(true);
    const ok = await setup({ store: a.store });
    await ok.callback({ code: "ok", state: ok.stateOf((await ok.start()).url) });
    expect((await ok.app.inject({ method: "GET", url: ok.url() })).json()).toMatchObject({ configured: true, needs_reconnect: false });
    expect((await ok.app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json().capabilities.google_calendar).toBe(true);
  });
  it("o evento no Google leva so titulo e horario: sem frase literal, sintoma ou remedio", async () => {
    const a = await setup();
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    a.g.calls.length = 0;
    await a.app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Estou com dor no joelho e minha consulta ficou pra sexta às quatro." } });
    a.adv(11); await runDueActions(a.deps); await settle(a.store);
    const post = a.g.calls.find((c) => c.method === "POST" && c.url.includes("/events"))!;
    const sent = JSON.parse(post.body);
    expect(sent.summary).toBe("Consulta - Seu José");
    expect(JSON.stringify(sent)).not.toMatch(/dor|joelho|sexta/i);
  });
});

suite("desconectar", () => {
  it("revoga o refresh token no Google e apaga do banco", async () => {
    const a = await setup();
    await a.callback({ code: "ok", state: a.stateOf((await a.start()).url) });
    expect((await a.app.inject({ method: "DELETE", url: a.url() })).statusCode).toBe(200);
    expect(a.g.revoked).toEqual(["RT-secreto-123"]);
    expect(await a.store.getGoogleIntegration(DEMO_ELDER_ID)).toBeUndefined();
    expect((await a.app.inject({ method: "GET", url: a.url() })).json().configured).toBe(false);
  });
});

suite("a tela", () => {
  it("/voice-lab/conectar-google e servida e o painel do laboratorio aponta para ela", async () => {
    const a = await setup();
    registerLab(a.app, { personId: DEMO_ELDER_ID });
    const r = await a.app.inject({ method: "GET", url: "/voice-lab/conectar-google" });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain("Conectar com o Google");
    expect(r.body).toContain("/api/voice/v1/");
    const painel = (await a.app.inject({ method: "GET", url: "/voice-lab/painel" })).body;
    expect(painel).toContain("/voice-lab/conectar-google");
    expect(painel).toContain('id="t3"'); // aba Google para testar a conexao com outra conta
    expect(painel).toContain("/integrations/google/oauth/start");
  });
});

