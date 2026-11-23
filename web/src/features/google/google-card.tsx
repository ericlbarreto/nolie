import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, PERSON_ID } from "../../lib/api";

/**
 * The "Google Agenda" app card (settings menu, tab Apps): connect the Google account that receives the
 * appointments the person mentions. Signing in happens on Google's page, in a new tab, and comes back to this screen.
 */

interface GoogleStatus {
  configured: boolean;
  mode: "oauth" | "service_account" | "env" | null;
  account_email: string | null;
  calendar_summary: string | null;
  oauth_mode: "app_calendar" | "primary" | null;
  needs_reconnect: boolean;
  oauth_available: boolean;
  can_store: boolean;
  redirect_uri: string;
  connected_at: string | null;
}

const base = `/api/voice/v1/elders/${PERSON_ID}/integrations/google`;
const MSG: Record<string, string> = {
  denied: "Você cancelou no Google. Nada foi conectado.",
  missing_permission: "Faltou aceitar a permissão da agenda. Conecte de novo e deixe a opção de agenda marcada.",
  no_refresh_token: "O Google não devolveu a autorização duradoura. Tente de novo e aceite tudo.",
  reauthorize: "O Google recusou o código ou a autorização expirou. Tente de novo.",
  api_disabled: "A Google Calendar API não está ativada no projeto do app.",
  network: "Não consegui falar com o Google. Tente de novo.",
};

const btn = "cursor-pointer rounded-full px-4 py-2 text-[14px] leading-5 font-medium transition-colors disabled:cursor-wait disabled:opacity-60";
const dark = `${btn} bg-ink text-white hover:bg-primary-strong`;
const line = `${btn} border border-rule text-ink hover:bg-[#F2F1F4]`;

/** Google's four-colour "G" (the brand mark), drawn inline so no image is needed. */
function GoogleMark() {
  return (
    <svg width="26" height="26" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.5-4.1 7-10.2 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

export function GoogleCard({ onResult }: { onResult?: () => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"app_calendar" | "primary">("app_calendar");
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState<null | "connect" | "test" | "disconnect">(null);
  const [waiting, setWaiting] = useState(false);
  const [blockedUrl, setBlockedUrl] = useState<string | null>(null);

  const status = useQuery({ queryKey: ["voice", "google"], refetchInterval: waiting ? 3000 : false, queryFn: () => apiGet<GoogleStatus>(base) });
  const g = status.data;
  const connected = !!g?.configured && !g.needs_reconnect;
  const own = connected && g?.mode === "oauth"; // the person's own Google account

  // Back from Google: ?google=connected|denied|error&code=... → show the result.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const r = q.get("google");
    if (!r) return;
    setNote(r === "connected" ? { tone: "ok", text: "Conta conectada. Faça o teste abaixo." } : { tone: "bad", text: r === "denied" ? MSG.denied! : (MSG[q.get("code") ?? ""] ?? "Algo deu errado ao conectar. Tente de novo.") });
    for (const k of ["google", "code", "elder"]) q.delete(k);
    window.history.replaceState(null, "", `${window.location.pathname}${q.toString() ? `?${q}` : ""}`);
    onResult?.();
  }, [onResult]);

  useEffect(() => { if (waiting && own) { setWaiting(false); setNote({ tone: "ok", text: "Conta conectada." }); } }, [waiting, own]);
  useEffect(() => { if (!waiting) return; const t = setTimeout(() => setWaiting(false), 120_000); return () => clearTimeout(t); }, [waiting]);

  async function connect() {
    setNote(null); setBlockedUrl(null); setBusy("connect");
    const w = window.open("about:blank", "_blank"); // opened on the click: after the request a pop-up blocker would stop it
    try {
      const d = await apiPost<{ ok: boolean; url?: string }>(`${base}/oauth/start`, { mode, return_to: `${window.location.origin}${window.location.pathname}` });
      if (!d.ok || !d.url) throw new Error("start");
      if (w) w.location.href = d.url; else setBlockedUrl(d.url);
      setWaiting(true);
    } catch {
      w?.close();
      setNote({ tone: "bad", text: g && !g.oauth_available ? "O servidor ainda não tem o cliente OAuth do Google configurado." : "Não consegui iniciar a conexão." });
    } finally { setBusy(null); }
  }

  async function test() {
    setNote(null); setBusy("test");
    try {
      const d = await apiPost<{ ok: boolean; calendar_summary?: string; hint?: string }>(`${base}/test`, {});
      setNote(d.ok ? { tone: "ok", text: `Funcionando: criei e apaguei um evento de teste em “${d.calendar_summary}”.` } : { tone: "bad", text: d.hint ?? "Falhou." });
    } catch { setNote({ tone: "bad", text: "Não consegui testar agora." }); }
    setBusy(null);
    void qc.invalidateQueries({ queryKey: ["voice", "google"] });
  }

  async function disconnect() {
    if (!window.confirm("Desconectar o Google Agenda? O Nolie deixa de criar eventos e a autorização é revogada no Google.")) return;
    setNote(null); setBusy("disconnect");
    try { await apiDelete(base); setNote({ tone: "ok", text: "Desconectado." }); } catch { setNote({ tone: "bad", text: "Não consegui desconectar." }); }
    setBusy(null);
    void qc.invalidateQueries({ queryKey: ["voice", "google"] });
  }

  const chip = connected
    ? { text: "Conectado", cls: "bg-resolved-soft text-resolved" }
    : g?.needs_reconnect ? { text: "Precisa reconectar", cls: "bg-[#FFF4DC] text-[#6B4000]" } : { text: "Não conectado", cls: "bg-[#F2F1F4] text-ink-muted" };

  return (
    <section aria-labelledby="google-card-title" className="flex flex-col gap-4 rounded-[14px] border border-rule bg-white p-5">
      <div className="flex items-start gap-3">
        <GoogleMark />
        <div className="flex min-w-0 grow flex-col gap-0.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="google-card-title" className="text-[16px] leading-6 font-semibold text-ink">Google Agenda</h3>
            {g && <span className={`rounded-full px-2.5 py-0.5 text-xs leading-[18px] font-medium ${chip.cls}`}>{chip.text}</span>}
          </div>
          <p className="text-[13px] leading-5 text-ink-muted">Quando o Seu José falar de uma consulta, o Nolie coloca na sua agenda. Só título e horário, nada de saúde.</p>
        </div>
      </div>

      {note && <p role="status" className={`rounded-[10px] px-3 py-2 text-[13px] leading-5 ${note.tone === "ok" ? "bg-resolved-soft text-resolved" : "bg-[#FDECEA] text-[#7A1710]"}`}>{note.text}</p>}
      {status.isError && <p className="text-[13px] leading-5 text-pending">Sem conexão com o servidor.</p>}
      {g?.needs_reconnect && <p className="rounded-[10px] bg-[#FFF4DC] px-3 py-2 text-[13px] leading-5 text-[#6B4000]">O Google encerrou a autorização{g.account_email ? ` de ${g.account_email}` : ""}. As consultas seguem na agenda do Nolie; conecte de novo para voltar a criar no Google.</p>}

      {connected && g && (
        <dl className="flex flex-col gap-2 rounded-[10px] bg-[#F6F5F8] px-3 py-3 text-[13px] leading-5">
          <div className="flex justify-between gap-3"><dt className="text-ink-muted">Origem</dt><dd className="font-medium text-ink">{g.mode === "oauth" ? "conta conectada" : g.mode === "service_account" ? "conta de serviço" : "configurada no servidor"}</dd></div>
          {g.account_email && <div className="flex justify-between gap-3"><dt className="text-ink-muted">Conta</dt><dd className="font-medium text-ink">{g.account_email}</dd></div>}
          {g.calendar_summary && <div className="flex justify-between gap-3"><dt className="text-ink-muted">Agenda</dt><dd className="font-medium text-ink">{g.calendar_summary}</dd></div>}
        </dl>
      )}

      {g && !own && (
        <fieldset className="flex flex-col gap-2 text-[13px] leading-5 text-ink">
          <legend className="pb-1 text-ink-muted">O que o Nolie pode usar</legend>
          <label className="flex cursor-pointer gap-2"><input type="radio" name="gmode" checked={mode === "app_calendar"} onChange={() => setMode("app_calendar")} /><span><b>Uma agenda só dele</b> (recomendado): cria “Nolie – Seu José” e não vê as suas outras agendas.</span></label>
          <label className="flex cursor-pointer gap-2"><input type="radio" name="gmode" checked={mode === "primary"} onChange={() => setMode("primary")} /><span><b>Minha agenda principal</b>: pede mais permissão.</span></label>
        </fieldset>
      )}

      {g && !g.oauth_available && <p className="rounded-[10px] bg-[#FFF4DC] px-3 py-2 text-[13px] leading-5 text-[#6B4000]">O servidor ainda não tem o app cadastrado no Google (GOOGLE_OAUTH_CLIENT_ID e GOOGLE_OAUTH_CLIENT_SECRET). Endereço de retorno a cadastrar: <code className="break-all">{g.redirect_uri}</code></p>}
      {g && g.oauth_available && !g.can_store && <p className="rounded-[10px] bg-[#FFF4DC] px-3 py-2 text-[13px] leading-5 text-[#6B4000]">Falta APP_SECRET no servidor para guardar a autorização com segurança.</p>}
      {connected && !own && <p className="text-[13px] leading-5 text-ink-muted">Hoje as consultas vão para uma agenda configurada no servidor. Ao conectar a sua conta, ela passa a ter prioridade.</p>}

      <div className="flex flex-wrap gap-2">
        {connected && <button type="button" className={own ? dark : line} disabled={busy !== null} onClick={test}>{busy === "test" ? "Testando…" : "Testar agora"}</button>}
        {own ? (
          <>
            <button type="button" className={line} disabled={busy !== null} onClick={connect}>Trocar de conta</button>
            <button type="button" className={line} disabled={busy !== null} onClick={disconnect}>Desconectar</button>
          </>
        ) : (
          <button type="button" className={dark} disabled={busy !== null || !g?.oauth_available || !g?.can_store} onClick={connect}>
            {busy === "connect" ? "Abrindo o Google…" : g?.needs_reconnect ? "Conectar de novo" : connected ? "Conectar a minha conta Google" : "Conectar com o Google"}
          </button>
        )}
      </div>

      {waiting && !own && <p className="text-[13px] leading-5 text-ink-muted">Continue na aba do Google. Esta tela atualiza sozinha quando terminar.</p>}
      {blockedUrl && <p className="text-[13px] leading-5 text-ink-muted">O navegador bloqueou a nova aba. <a className="font-medium text-ink underline" href={blockedUrl} target="_blank" rel="noreferrer">Abrir o Google</a>.</p>}
      <p className="text-xs leading-[18px] text-ink-muted">Você pode desconectar quando quiser, também em myaccount.google.com/permissions.</p>
    </section>
  );
}
