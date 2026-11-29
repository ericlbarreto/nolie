import type { Deps } from "./engine.js";
import type { GoogleCalendar } from "./google.js";
import { unseal } from "./secrets.js";
import type { ElderRow } from "./store.js";
import type { ServiceAccount } from "./google.js";

export interface GoogleResolved {
  client: GoogleCalendar;
  calendarId: string;
  /** oauth = o usuario conectou a propria conta; ui = chave de conta de servico colada na tela; env = servidor (.env). */
  source: "ui" | "env" | "oauth";
  clientEmail?: string;
}

/**
 * Qual Google Agenda usar para este idoso: a configurada pela TELA (credencial criptografada no banco,
 * disponivel para a API e para workers em outros processos) ou, se nao houver, a do servidor (.env).
 */
export async function resolveGoogle(deps: Deps, elder: ElderRow): Promise<GoogleResolved | null> {
  const rec = await deps.store.getGoogleIntegration(elder.id);
  if (rec && deps.cfg.appSecret && rec.mode === "oauth") {
    if (deps.googleOAuth && !rec.needs_reconnect) { // autorizacao recusada pelo Google: nao oferece ate reconectar
      const cached = deps.googleCache.get(elder.id);
      let client = cached && cached.stamp === rec.updated_at ? cached.client : null;
      if (!client) {
        try {
          client = deps.googleOAuth.clientFor(unseal<{ refresh_token: string }>(rec.sealed, deps.cfg.appSecret).refresh_token);
          deps.googleCache.set(elder.id, { stamp: rec.updated_at, client });
        } catch {
          console.error("google: nao consegui abrir a autorizacao salva (APP_SECRET mudou?)");
        }
      }
      if (client) return { client, calendarId: rec.calendar_id, source: "oauth", clientEmail: rec.account_email ?? undefined };
    }
  } else if (rec && deps.cfg.appSecret) {
    const stamp = rec.updated_at;
    const cached = deps.googleCache.get(elder.id);
    let client = cached && cached.stamp === stamp ? cached.client : null;
    if (!client) {
      try {
        const account = unseal<ServiceAccount>(rec.sealed, deps.cfg.appSecret);
        client = deps.googleFactory(account);
        deps.googleCache.set(elder.id, { stamp, client });
      } catch {
        console.error("google: nao consegui abrir a credencial salva (APP_SECRET mudou?)");
        client = null;
      }
    }
    if (client) return { client, calendarId: rec.calendar_id, source: "ui", clientEmail: rec.client_email };
  }
  // Evaluator mode: the team's calendar (GOOGLE_CALENDAR_ID and the server account) is never a demo Seu José's.
  if (deps.evaluatorMode) return null;
  const calendarId = elder.google_calendar_id || deps.cfg.googleCalendarId;
  if (deps.google && calendarId) return { client: deps.google, calendarId, source: "env" };
  return null;
}
