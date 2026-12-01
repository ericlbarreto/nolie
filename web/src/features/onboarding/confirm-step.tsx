import { useEffect, useState } from "react";
import { apiGet, apiPostCoded } from "../../lib/api";
import { saveSession, type Session } from "../../lib/session";
import { formatCode, pendingOutcome, type StartAnswer } from "./form";
import { AGENDA_STEP } from "./gate";
import { darkButton, linkButton, SlotsFullCard, StateCard, WHATSAPP_GREEN, WhatsAppIcon } from "./ui";

/**
 * "Último passo": the code to send from the evaluator's own WhatsApp, the button that opens WhatsApp with the
 * message ready, and the wait. The screen polls `GET /api/onboarding/pending/:id` every 2 s for the code's 10
 * minutes; once the message arrives it keeps the session and opens the agenda step (then "Pronto") with a full page load (the app's
 * modules read the session once, at load).
 */

const POLL_MS = 2_000;
const MAX_WAIT_MS = 10 * 60_000;

let finishing = false;

/** Keeps the session and opens the Google Agenda step, once. */
function finish(session: Session): void {
  if (finishing) return;
  finishing = true;
  saveSession(session);
  window.location.replace(AGENDA_STEP);
}

type View = "wait" | "phone_in_use" | "expired" | "lost" | "slots_full";

export function ConfirmStep({
  answer,
  startedAt,
  onNewCode,
  renewing,
  renewError,
}: {
  answer: StartAnswer;
  /** When `answer` arrived (ms): the poll stops at the code's expiry. */
  startedAt: number;
  /** Asks the API for a new code with the same form data. */
  onNewCode: () => void;
  renewing: boolean;
  renewError: string | null;
}) {
  const [view, setView] = useState<View>("wait");
  const [entering, setEntering] = useState(false);
  const [enterError, setEnterError] = useState<string | null>(null);
  const deadline = startedAt + Math.min(answer.expires_in_s * 1000, MAX_WAIT_MS);
  const pendingPath = `/api/onboarding/pending/${encodeURIComponent(answer.pending_id)}`;

  useEffect(() => {
    if (view !== "wait") return;
    let stopped = false;
    let busy = false;
    // Once the page is leaving for "Pronto" nothing may ask again: a late "already used" answer would flash the
    // "lost" card while the next page loads.
    const tick = async () => {
      if (busy || finishing) return;
      busy = true;
      try {
        const out = pendingOutcome(await apiGet<unknown>(pendingPath), Date.now(), deadline);
        // The session is handed out once only: keep it even if this effect was just cleaned up.
        if (out.kind === "done") {
          window.clearInterval(timer);
          return finish(out.session);
        }
        if (!stopped && !finishing && out.kind !== "wait") setView(out.kind);
      } catch {
        // No answer (network, restart): keep asking until the code's time is up.
        if (!stopped && !finishing && Date.now() >= deadline) setView("expired");
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void tick(), POLL_MS);
    // Back from the WhatsApp app (same phone): ask right away instead of waiting for a throttled timer.
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [view, pendingPath, deadline]);

  const enter = async () => {
    setEntering(true);
    setEnterError(null);
    try {
      const out = pendingOutcome(await apiPostCoded<unknown>(`/api/onboarding/enter/${encodeURIComponent(answer.pending_id)}`), Date.now(), deadline);
      if (out.kind === "done") return finish(out.session);
      setView("expired");
    } catch (e) {
      // 409: the 10 minutes are over (or that signup was closed meanwhile). Anything else: try again.
      if ((e as { status?: number }).status === 409) setView("expired");
      else setEnterError("Não deu para falar com a Nolie agora. Tente de novo.");
    } finally {
      setEntering(false);
    }
  };

  const newCodeButton = (label: string) => (
    <button type="button" onClick={onNewCode} disabled={renewing} className={darkButton}>
      {renewing ? "Gerando…" : label}
    </button>
  );

  return (
    <div className="flex flex-col gap-7 md:gap-8">
      <header className="flex flex-col gap-[14px]">
        <p className="text-xs leading-4 font-semibold tracking-[0.08em] text-primary-strong uppercase">Quase lá</p>
        <h1 className="text-xl leading-[34px] font-bold tracking-[-0.035em] text-ink md:text-3xl md:leading-[44px]">Confirme que este WhatsApp é seu.</h1>
        <p className="text-[16px] leading-6 text-ink-muted md:text-base md:leading-[26px]">
          Mande o código abaixo para a Nolie. A mensagem já vai pronta: é só tocar em enviar.
        </p>
      </header>

      <div className="flex flex-col gap-[6px] rounded-[16px] bg-paper p-6 md:p-7">
        <p className="text-[14px] leading-[18px] text-ink-muted">Seu código</p>
        <p className="text-[44px] leading-[56px] font-bold tracking-[0.12em] text-ink tabular-nums md:text-4xl md:leading-[68px]" aria-label={`Código ${answer.code.split("").join(" ")}`}>
          {formatCode(answer.code)}
        </p>
        <p className="text-[14px] leading-[18px] text-ink-muted">Vale por 10 minutos · o número que mandar a mensagem passa a receber os avisos</p>
      </div>

      {view === "wait" && (
        <div className="flex flex-col gap-4">
          <a
            href={answer.wa_link}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-[10px] rounded-full px-6 py-4 text-base leading-[22px] font-semibold text-white transition-[transform,filter] duration-200 ease-out-soft hover:brightness-110 active:scale-[0.98]"
            style={{ backgroundColor: WHATSAPP_GREEN }}
          >
            <WhatsAppIcon size={20} color="#FFFFFF" />
            Confirmar pelo WhatsApp
          </a>
          <div aria-live="polite" className="flex items-center gap-[10px] rounded-lg border border-dashed border-rule px-4 py-[14px]">
            <span aria-hidden className="dot-ping relative size-[10px] shrink-0 rounded-full bg-current text-primary" />
            <p className="text-sm leading-[18px] text-ink">Aguardando a sua mensagem… a tela segue sozinha quando ela chegar.</p>
          </div>
          <button type="button" onClick={onNewCode} disabled={renewing} className={linkButton}>
            {renewing ? "Gerando outro código…" : "Gerar outro código"}
          </button>
        </div>
      )}

      {view === "phone_in_use" && (
        <StateCard
          tone="pending"
          eyebrow="Número já cadastrado"
          title="Este WhatsApp já tem um Seu José."
          action={
            <>
              <button type="button" onClick={() => void enter()} disabled={entering} className={darkButton}>
                {entering ? "Entrando…" : "Entrar no meu cadastro"}
              </button>
              {enterError && <p role="alert" className="text-[13px] leading-5 text-urgent">{enterError}</p>}
            </>
          }
        >
          Você confirmou o número agora, então pode voltar ao seu cadastro de antes.
        </StateCard>
      )}

      {view === "expired" && (
        <StateCard tone="urgent" eyebrow="Código expirou" title="Passaram os 10 minutos." action={newCodeButton("Gerar novo código")}>
          Seus dados continuam aqui. Gere um código novo e mande de novo.
        </StateCard>
      )}

      {view === "lost" && (
        <StateCard tone="pending" eyebrow="Número confirmado" title="Seu WhatsApp já foi confirmado." action={newCodeButton("Gerar novo código")}>
          Esta tela não conseguiu abrir o cadastro. Gere um código novo e mande de novo: a Nolie reconhece o seu número.
        </StateCard>
      )}

      {view === "slots_full" && <SlotsFullCard />}

      {renewError && <p role="alert" className="text-[13px] leading-5 text-urgent">{renewError}</p>}
    </div>
  );
}
