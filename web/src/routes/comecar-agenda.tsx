import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { apiPost } from "../lib/api";
import { getBoot } from "../lib/session";
import { GOOGLE_MSG, googleBase, googleKey, isGoogleConnected, useGoogleStatus } from "../features/google/status";
import { AGENDA_STEP } from "../features/onboarding/gate";
import { darkButton, OnboardingHeader } from "../features/onboarding/ui";

/**
 * `/comecar/agenda`: the signup's last step, right after the WhatsApp is confirmed. The evaluator connects their
 * Google Agenda (the Nolie creates its own calendar there, "Nolie – Seu José", and sees nothing else); until it is
 * connected the platform and "Pronto" send back here (`agendaTarget`). Google's page opens in this same tab and
 * comes back with `?google=connected|denied|error`.
 */
export default function ComecarAgenda() {
  const boot = getBoot();
  if (!boot.required) return <Navigate to="/painel" replace />;
  if (!boot.session) return <Navigate to="/comecar" replace />;
  return <AgendaStep />;
}

/** The answer Google sent back in the address, then removed from it. */
function readReturn(): string | null {
  const q = new URLSearchParams(window.location.search);
  const r = q.get("google");
  if (!r) return null;
  const text = r === "connected" ? null : r === "denied" ? GOOGLE_MSG.denied! : (GOOGLE_MSG[q.get("code") ?? ""] ?? "Algo deu errado ao conectar. Tente de novo.");
  window.history.replaceState(null, "", window.location.pathname);
  return text ?? "";
}

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.5-4.1 7-10.2 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function AgendaStep() {
  const qc = useQueryClient();
  const status = useGoogleStatus();
  const g = status.data;
  const connected = isGoogleConnected(g);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  // Back from Google: show the refusal, or read the new status.
  useEffect(() => {
    const back = readReturn();
    if (back === null) return;
    if (back) setError(back);
    void qc.invalidateQueries({ queryKey: googleKey });
  }, [qc]);

  async function connect() {
    setError(null);
    setOpening(true);
    try {
      const d = await apiPost<{ ok: boolean; url?: string }>(`${googleBase}/oauth/start`, { mode: "app_calendar", return_to: `${window.location.origin}${AGENDA_STEP}` });
      if (!d.ok || !d.url) throw new Error("start");
      window.location.assign(d.url);
    } catch {
      setOpening(false);
      setError(g && !g.oauth_available ? "O servidor ainda não tem a conexão com o Google configurada. Fale com a equipe da Nolie." : "Não consegui abrir o Google. Tente de novo.");
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-ink">
      <OnboardingHeader note="Último passo" />
      <main className="mx-auto flex w-full flex-col gap-7 px-5 pt-7 pb-10 md:w-[560px] md:gap-8 md:px-0 md:pt-20 md:pb-20">
        <header className="flex flex-col gap-[14px]">
          <p className="text-xs leading-4 font-semibold tracking-[0.08em] text-primary-strong uppercase">Último passo · Google Agenda</p>
          <h1 className="text-xl leading-[34px] font-bold tracking-[-0.035em] text-ink md:text-3xl md:leading-[44px]">
            {connected ? "Agenda conectada." : "Conecte a sua agenda do Google."}
          </h1>
          <p className="text-[16px] leading-6 text-ink-muted md:text-base md:leading-[26px]">
            Quando o Seu José falar de uma consulta, a Nolie coloca na sua agenda. Ela cria uma agenda só dela, “Nolie – Seu José”, e não vê as suas outras. Só título e horário, nada de saúde.
          </p>
        </header>

        {connected && g ? (
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-3 rounded-[16px] bg-resolved-soft p-5">
              <GoogleMark />
              <div className="flex min-w-0 flex-col">
                <p className="text-[15px] leading-5 font-semibold text-ink">{g.calendar_summary ?? "Agenda da Nolie"}</p>
                {g.account_email && <p className="truncate text-[13px] leading-[18px] text-ink-muted">{g.account_email}</p>}
              </div>
            </div>
            <Link to="/pronto" className={`${darkButton} w-full md:w-fit md:px-8`}>Continuar</Link>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {error && <p role="alert" className="rounded-[12px] bg-urgent-soft px-4 py-3 text-[14px] leading-5 text-urgent">{error}</p>}
            {status.isError && !error && (
              <p role="alert" className="rounded-[12px] bg-urgent-soft px-4 py-3 text-[14px] leading-5 text-urgent">Não consegui ver se a agenda já está conectada. Tente conectar mesmo assim.</p>
            )}
            <button type="button" onClick={() => void connect()} disabled={opening || status.isPending} className={`${darkButton} w-full gap-2.5 md:w-fit md:px-7`}>
              <span className="flex size-6 items-center justify-center rounded-full bg-white"><GoogleMark /></span>
              {opening ? "Abrindo o Google…" : "Conectar com o Google"}
            </button>
            <p className="text-[13px] leading-5 text-ink-muted">Você pode desconectar quando quiser, em Configurações › Apps ou em myaccount.google.com/permissions.</p>
          </div>
        )}
      </main>
    </div>
  );
}
