import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Logo } from "../../components/brand";

/** The pieces the evaluator's pages share (`/comecar`, `/pronto`, `/entrar`, the wristband's pairing states). */

/** WhatsApp's own green (Paper "Confirmar pelo WhatsApp"); not a theme token. */
export const WHATSAPP_GREEN = "#1F8F4E";

export const darkButton =
  "flex cursor-pointer items-center justify-center rounded-full bg-ink px-5 py-[13px] text-sm leading-[18px] font-semibold text-white transition-[transform,background-color] duration-200 ease-out-soft hover:bg-primary-strong active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60";

export const linkButton =
  "w-fit cursor-pointer text-[14px] leading-[18px] font-medium text-primary-strong underline decoration-1 underline-offset-[3px] hover:text-ink disabled:cursor-not-allowed disabled:opacity-60";

/** The outlined pill (Paper "Falar com a Nolie no WhatsApp"). */
export const outlineButton =
  "flex cursor-pointer items-center justify-center gap-2 rounded-full border border-rule bg-white px-[22px] py-[13px] text-sm leading-[18px] font-semibold text-ink transition-[transform,border-color] duration-200 ease-out-soft hover:border-ink-muted active:scale-[0.98]";

export function WhatsAppIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M4 20l1.2-3.6A8 8 0 1 1 8 19.1z" fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

/** The top bar of the evaluator's pages: the logo (to the landing) and an optional note on the right. */
export function OnboardingHeader({ note }: { note?: string }) {
  return (
    <header className="flex items-center justify-between border-b border-rule px-5 py-[18px] md:px-16 md:py-6">
      <Link to="/" aria-label="Nolie, início">
        <Logo />
      </Link>
      {note && <p className="text-xs leading-4 text-ink-muted md:text-sm md:leading-[18px]">{note}</p>}
    </header>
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

/** "Copiar link": the wristband link to the clipboard; where the clipboard is refused, the link to copy by hand. */
export function CopyLink({ link, label, className }: { link: string; label: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setState("copied");
    } catch {
      setState("manual");
    }
  };
  return (
    <span className={`flex flex-col items-center gap-2 ${className ?? ""}`}>
      <button type="button" onClick={() => void copy()} className="w-fit cursor-pointer text-[14px] leading-[18px] font-semibold text-primary-strong underline decoration-1 underline-offset-[3px] hover:text-ink">
        {state === "copied" ? "Link copiado" : label}
      </button>
      <span aria-live="polite" className="sr-only">{state === "copied" ? "Link da pulseira copiado." : ""}</span>
      {state === "manual" && (
        <input
          readOnly
          value={link}
          aria-label="Link da pulseira"
          onFocus={(e) => e.currentTarget.select()}
          className="w-full rounded-[10px] border border-rule bg-white px-3 py-2 text-[13px] leading-[18px] text-ink"
        />
      )}
    </span>
  );
}
