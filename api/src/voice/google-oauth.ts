import { createHash, randomBytes } from "node:crypto";
import { makeCalendarClient, type GoogleCalendar } from "./google.js";

/**
 * "Conectar com o Google" (OAuth 2.0, fluxo de codigo com PKCE). O usuario autoriza com a PROPRIA conta;
 * o app guarda so o refresh token (criptografado). Dois modos, do menor para o maior acesso:
 *  - app_calendar (padrao): escopo calendar.app.created. O app cria uma agenda "Nolie" so dele; nao ve nem altera as outras.
 *  - primary: escopo calendar.events. Cria os eventos na agenda principal do usuario.
 */
export type OAuthMode = "app_calendar" | "primary";

export const SCOPES: Record<OAuthMode, string[]> = {
  app_calendar: ["openid", "email", "https://www.googleapis.com/auth/calendar.app.created"],
  primary: ["openid", "email", "https://www.googleapis.com/auth/calendar.events"],
};

export class GoogleOAuthError extends Error {
  constructor(public code: string, message?: string) { super(message ?? `google_oauth_${code}`); }
}

const b64url = (b: Buffer) => b.toString("base64url");
export const newVerifier = (): string => b64url(randomBytes(48));
export const challengeOf = (verifier: string): string => b64url(createHash("sha256").update(verifier).digest());

export interface OAuthTokens { access_token: string; refresh_token?: string; expires_in?: number; email?: string; /** escopos que o usuario REALMENTE concedeu (ele pode desmarcar) */ scope?: string }

export interface GoogleOAuthApi {
  redirectUri: string;
  authUrl(o: { mode: OAuthMode; state: string; challenge: string; loginHint?: string }): string;
  exchange(code: string, verifier: string): Promise<OAuthTokens>;
  /** Cliente da API de agenda que renova o token de acesso sozinho a partir do refresh token. */
  clientFor(refreshToken: string): GoogleCalendar;
  revoke(refreshToken: string): Promise<void>;
}

/** O id_token vem direto do endpoint de token do Google (TLS), entao basta ler o corpo para pegar o e-mail. */
function emailFromIdToken(idToken?: string): string | undefined {
  try { return idToken ? (JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString()) as { email?: string }).email : undefined; } catch { return undefined; }
}

export function makeGoogleOAuth(o: { clientId: string; clientSecret: string; redirectUri: string; fetchImpl?: typeof fetch; now?: () => Date }): GoogleOAuthApi {
  const f = o.fetchImpl ?? fetch;
  const now = o.now ?? (() => new Date());
  const form = (p: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(p).toString(), signal: AbortSignal.timeout(10000) });

  async function tokenCall(p: Record<string, string>): Promise<Record<string, unknown>> {
    const res = await f("https://oauth2.googleapis.com/token", form({ client_id: o.clientId, client_secret: o.clientSecret, ...p }));
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new GoogleOAuthError(typeof j.error === "string" ? j.error : `http_${res.status}`);
    return j;
  }

  return {
    redirectUri: o.redirectUri,
    authUrl({ mode, state, challenge, loginHint }) {
      const q = new URLSearchParams({
        response_type: "code", client_id: o.clientId, redirect_uri: o.redirectUri, scope: SCOPES[mode].join(" "), state,
        code_challenge: challenge, code_challenge_method: "S256",
        access_type: "offline", // devolve o refresh token
        prompt: "consent", // garante o refresh token mesmo se ja autorizou antes
        include_granted_scopes: "false",
      });
      if (loginHint) q.set("login_hint", loginHint);
      return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
    },
    async exchange(code, verifier) {
      const j = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: o.redirectUri, code_verifier: verifier });
      return { access_token: String(j.access_token ?? ""), refresh_token: typeof j.refresh_token === "string" ? j.refresh_token : undefined, expires_in: Number(j.expires_in ?? 3600), email: emailFromIdToken(j.id_token as string | undefined), scope: typeof j.scope === "string" ? j.scope : undefined };
    },
    clientFor(refreshToken) {
      let cached: { v: string; exp: number } | null = null;
      return makeCalendarClient(async () => {
        if (cached && cached.exp - 60_000 > now().getTime()) return cached.v;
        const j = await tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken });
        cached = { v: String(j.access_token), exp: now().getTime() + Number(j.expires_in ?? 3600) * 1000 };
        return cached.v;
      }, f);
    },
    async revoke(refreshToken) {
      await f("https://oauth2.googleapis.com/revoke", form({ token: refreshToken })).catch(() => {}); // melhor esforco
    },
  };
}
