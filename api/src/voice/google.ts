import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

/**
 * Google Agenda por conta de servico (sem OAuth de usuario): a agenda da familia precisa ser COMPARTILHADA
 * com o e-mail da conta de servico (permissao "fazer alteracoes em eventos"). So cria eventos.
 * Configuracao: GOOGLE_SERVICE_ACCOUNT_JSON (caminho do arquivo ou o JSON) + GOOGLE_CALENDAR_ID.
 */
export interface GoogleCalendar {
  createEvent(e: { calendarId: string; summary: string; startIso: string; durationMin?: number; description?: string }): Promise<{ id: string; htmlLink: string }>;
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
  /** Le a agenda (confirma que o ID existe e que a conta de servico enxerga). */
  getCalendar(calendarId: string): Promise<{ summary: string }>;
  /** So no OAuth com escopo calendar.app.created: cria uma agenda secundaria so do app (ex.: "Nolie"). */
  createCalendar?(name: string): Promise<{ id: string; summary: string }>;
}

export interface ServiceAccount { client_email: string; private_key: string }

/** Erro da API do Google com o motivo (reason) para explicar ao usuario o que falta. */
export class GoogleApiError extends Error {
  constructor(public status: number, public reason: string, message: string) { super(message); }
}

/** Valida o JSON da conta de servico colado na tela. NUNCA inclui o conteudo no erro. */
export function parseServiceAccount(text: string): ServiceAccount {
  let j: Record<string, unknown>;
  try { j = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("invalid_json"); }
  if (j.type !== "service_account" || typeof j.client_email !== "string" || typeof j.private_key !== "string" || !j.private_key.includes("PRIVATE KEY")) throw new Error("not_a_service_account");
  return { client_email: j.client_email, private_key: j.private_key };
}

/** Traduz o erro em causa provavel e o que fazer (sem expor segredos). */
export function explainGoogleError(e: unknown, clientEmail?: string): { code: string; hint: string } {
  const m = String((e as Error)?.message ?? e);
  const g = e instanceof GoogleApiError ? e : null;
  if ((e as { code?: string })?.code === "invalid_grant") return { code: "reauthorize", hint: "A autorização do Google expirou ou foi revogada. Conecte a conta de novo." };
  if ((e as { code?: string })?.code === "missing_permission") return { code: "missing_permission", hint: "Faltou aceitar a permissão da agenda no Google. Conecte de novo e deixe marcada a opção de agenda." };
  if (m === "invalid_json") return { code: "invalid_json", hint: "O conteúdo colado não é um JSON válido. Cole o arquivo inteiro da chave." };
  if (m === "not_a_service_account") return { code: "not_a_service_account", hint: "Esse JSON não é de uma conta de serviço. Crie uma chave do tipo JSON em IAM → Contas de serviço → Chaves." };
  if (m === "google_oauth_invalid_grant") return { code: "reauthorize", hint: "A autorização do Google expirou ou foi revogada. Conecte a conta de novo." };
  if (m.startsWith("google_token_http_")) return { code: "invalid_key", hint: "O Google recusou a chave (revogada, apagada ou de outro projeto). Gere uma chave nova da conta de serviço." };
  if (g?.reason === "accessNotConfigured" || /has not been used|is disabled/i.test(g?.message ?? "")) return { code: "api_disabled", hint: "A Google Calendar API não está ativada neste projeto. Ative em APIs e serviços → Biblioteca → Google Calendar API." };
  if (g?.status === 404) return { code: "calendar_not_found", hint: `ID da agenda errado ou a agenda não foi compartilhada${clientEmail ? ` com ${clientEmail}` : " com a conta de serviço"}. Compartilhe com a permissão "Fazer alterações em eventos".` };
  if (g?.reason === "insufficientPermissions") return { code: "scope", hint: "O Google recusou o escopo pedido pelo app (erro do Nolie, não seu). Avise o desenvolvedor." };
  if (g?.status === 403) return { code: "no_write_permission", hint: `A conta de serviço${clientEmail ? ` (${clientEmail})` : ""} enxerga a agenda, mas não pode criar eventos. No compartilhamento, escolha "Fazer alterações em eventos".` };
  if (/timeout|aborted|fetch failed/i.test(m)) return { code: "network", hint: "Não consegui falar com o Google. Verifique a internet e tente de novo." };
  return { code: "unknown", hint: "Falha inesperada ao falar com o Google Agenda." };
}

/** Teste completo: acha a agenda, cria um evento de teste e o apaga. Devolve o nome da agenda. */
export async function testGoogleConnection(g: GoogleCalendar, calendarId: string, now: () => Date = () => new Date()): Promise<{ calendar_summary: string; wrote_and_removed_test_event: boolean }> {
  const cal = await g.getCalendar(calendarId);
  const start = new Date(now().getTime() + 24 * 3600_000).toISOString();
  const ev = await g.createEvent({ calendarId, summary: "Teste Nolie (pode ignorar)", startIso: start, durationMin: 15, description: "Evento criado e apagado automaticamente para testar a conexão." });
  let removed = true;
  try { await g.deleteEvent(calendarId, ev.id); } catch { removed = false; }
  return { calendar_summary: cal.summary, wrote_and_removed_test_event: removed };
}

export function loadServiceAccount(src: string | undefined): ServiceAccount | null {
  if (!src) return null;
  try {
    const raw = src.trim().startsWith("{") ? src : readFileSync(src, "utf8");
    const j = JSON.parse(raw) as ServiceAccount;
    return j.client_email && j.private_key ? j : null;
  } catch {
    return null;
  }
}

const b64 = (x: Buffer | string) => Buffer.from(x).toString("base64url");

/** Cliente da API do Google Agenda para QUALQUER fonte de token (conta de servico ou OAuth do usuario). */
export function makeCalendarClient(getToken: () => Promise<string>, f: typeof fetch = fetch): GoogleCalendar {
  async function call(url: string, init: RequestInit, errName: string): Promise<Response> {
    const res = await f(url, { ...init, headers: { authorization: `Bearer ${await getToken()}`, "content-type": "application/json" }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) {
      let reason = "", msg = "";
      try { const j = (await res.clone().json()) as { error?: { message?: string; errors?: Array<{ reason?: string }> } }; reason = j.error?.errors?.[0]?.reason ?? ""; msg = j.error?.message ?? ""; } catch { /* corpo nao e JSON */ }
      throw new GoogleApiError(res.status, reason, `${errName}_http_${res.status}${msg ? `: ${msg}` : ""}`);
    }
    return res;
  }
  const base = "https://www.googleapis.com/calendar/v3/calendars";

  return {
    async getCalendar(calendarId) {
      // Le o nome da agenda pela lista de eventos (mesmo escopo "calendar.events"; calendars.get exigiria um escopo maior).
      const res = await call(`${base}/${encodeURIComponent(calendarId)}/events?maxResults=1&fields=summary`, { method: "GET" }, "google_calendar");
      const j = (await res.json()) as { summary?: string };
      return { summary: j.summary ?? calendarId };
    },
    async deleteEvent(calendarId, eventId) {
      await call(`${base}/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, { method: "DELETE" }, "google_calendar");
    },
    async createEvent(e) {
      const start = new Date(e.startIso);
      const end = new Date(start.getTime() + (e.durationMin ?? 60) * 60_000);
      const res = await call(`${base}/${encodeURIComponent(e.calendarId)}/events`, {
        method: "POST",
        body: JSON.stringify({
          summary: e.summary, description: e.description,
          start: { dateTime: start.toISOString(), timeZone: "America/Sao_Paulo" },
          end: { dateTime: end.toISOString(), timeZone: "America/Sao_Paulo" },
        }),
      }, "google_calendar");
      const j = (await res.json()) as { id?: string; htmlLink?: string };
      if (!j.id) throw new Error("google_event_missing");
      return { id: j.id, htmlLink: j.htmlLink ?? "" };
    },
    async createCalendar(name) {
      const res = await call("https://www.googleapis.com/calendar/v3/calendars", { method: "POST", body: JSON.stringify({ summary: name, timeZone: "America/Sao_Paulo", description: "Criada pelo Nolie para as consultas e lembretes da família." }) }, "google_calendar_create");
      const j = (await res.json()) as { id?: string; summary?: string };
      if (!j.id) throw new Error("google_calendar_missing");
      return { id: j.id, summary: j.summary ?? name };
    },
  };
}

export function makeGoogleCalendar(o: { account: ServiceAccount; fetchImpl?: typeof fetch; now?: () => Date }): GoogleCalendar {
  const f = o.fetchImpl ?? fetch;
  const now = o.now ?? (() => new Date());
  let token: { value: string; exp: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.exp - 60_000 > now().getTime()) return token.value;
    const iat = Math.floor(now().getTime() / 1000);
    const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claim = b64(JSON.stringify({ iss: o.account.client_email, scope: "https://www.googleapis.com/auth/calendar.events", aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 }));
    const sig = createSign("RSA-SHA256").update(`${head}.${claim}`).sign(o.account.private_key);
    const res = await f("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${b64(sig)}` }).toString(),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`google_token_http_${res.status}`);
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error("google_token_missing");
    token = { value: j.access_token, exp: now().getTime() + (j.expires_in ?? 3600) * 1000 };
    return token.value;
  }
  return makeCalendarClient(accessToken, f);
}
