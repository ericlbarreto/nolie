import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiGet, apiPostCoded } from "../../lib/api";
import { saveSession, type Session } from "../../lib/session";
import { formatCode, pendingOutcome, type StartAnswer } from "./form";

/**
 * "Último passo": the code to send from the evaluator's own WhatsApp, the button that opens WhatsApp with the
 * message ready, and the wait. The screen polls `GET /api/onboarding/pending/:id` every 2 s for the code's 10
 * minutes; once the message arrives it keeps the session and opens "Pronto" with a full page load (the app's
 * modules read the session once, at load).
 */

const POLL_MS = 2_000;
const MAX_WAIT_MS = 10 * 60_000;

/** WhatsApp's own green (Paper "Confirmar pelo WhatsApp"); not a theme token. */
const WHATSAPP_GREEN = "#1F8F4E";

export const darkButton =
  "flex cursor-pointer items-center justify-center rounded-full bg-ink px-5 py-[13px] text-sm leading-[18px] font-semibold text-white transition-[transform,background-color] duration-200 ease-out-soft hover:bg-primary-strong active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60";

const linkButton =
  "w-fit cursor-pointer text-[14px] leading-[18px] font-medium text-primary-strong underline decoration-1 underline-offset-[3px] hover:text-ink disabled:cursor-not-allowed disabled:opacity-60";

export function WhatsAppIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M4 20l1.2-3.6A8 8 0 1 1 8 19.1z" fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

type Tone = "pending" | "urgent" | "muted";
const toneClass: Record<Tone, string> = { pending: "text-pending", urgent: "text-urgent", muted: "text-ink-muted" };

/** One of the "5 Estados" cards: what happened, in one sentence, and the one thing to do next. */
export function StateCard({ tone, eyebrow, title, children, action }: { tone: Tone; eyebrow: string; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="flex flex-col gap-3 rounded-[16px] bg-paper p-6 md:p-7">
      <p className={`text-[12px] leading-4 font-semibold tracking-[0.08em] uppercase ${toneClass[tone]}`}>{eyebrow}</p>
      <h2 className="text-lg leading-[26px] font-bold tracking-[-0.02em] text-ink">{title}</h2>
      <p className="text-sm leading-[22px] text-ink-muted">{children}</p>
      {action}
    </div>
  );
}

export function SlotsFullCard() {
  return (
    <StateCard tone="muted" eyebrow="Vagas de teste" title="As vagas de teste acabaram por agora.">
      Fale com a equipe da Nolie para liberar uma vaga para você.
    </StateCard>
  );
}

let finishing = false;

/** Keeps the session and opens "Pronto", once. */
function finish(session: Session): void {
  if (finishing) return;
  finishing = true;
  saveSession(session);
  window.location.replace("/pronto");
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
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const out = pendingOutcome(await apiGet<unknown>(pendingPath), Date.now(), deadline);
        // The session is handed out once only: keep it even if this effect was just cleaned up.
        if (out.kind === "done") return finish(out.session);
        if (!stopped && out.kind !== "wait") setView(out.kind);
      } catch {
        // No answer (network, restart): keep asking until the code's time is up.
        if (!stopped && Date.now() >= deadline) setView("expired");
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
        <p className="text-xs leading-4 font-semibold tracking-[0.08em] text-primary-strong uppercase">Último passo</p>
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
