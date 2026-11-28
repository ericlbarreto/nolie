import type { ReactNode } from "react";
import { Link } from "react-router";
import { AnimatePresence, motion } from "motion/react";
import { Status } from "../../components/brand";
import { easeOutSoft } from "../../components/motion";
import type { Place } from "../painel/map";

const fade = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.3, ease: easeOutSoft },
} as const;

function BackArrow({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M15 18l-6-6 6-6" fill="none" stroke="#2B1747" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface HeaderProps {
  desktop: boolean;
  resolved: boolean;
  title: string;
  /** Phone location or registered address (`null`: unknown, nothing shown). */
  place: Place | null;
  /** "há 3 minutos" / "há 3 min" */
  ago: { long: string; short: string };
  resolvedAt: string;
  resolvedSummary: string;
  /** "Seu José não respondeu": what the triage found. `undefined` keeps the demo wording, `null` omits it. */
  lead?: string | null;
  /** Shown under the buttons when an action fails. */
  error?: string | null;
  /** True while an action is being sent. */
  busy?: boolean;
  onFalseAlarm: () => void;
  /** "Estou indo": tells the family (and stops the calls) that this caregiver is on the way. Omitted once someone did. */
  onAck?: () => void;
  onResolve: () => void;
}

const DEMO_LEAD = "Seu José não respondeu";
/** Parts separated by " · "; empty parts are dropped. */
const join = (parts: Array<ReactNode>): ReactNode[] =>
  parts.filter(Boolean).flatMap((part, i) => (i === 0 ? [part] : [" · ", part]));

/** The place text, followed by "Ver no mapa" when the phone gave coordinates. */
function placeParts(place: Place | null): ReactNode[] {
  if (!place) return [];
  return [
    place.text,
    place.link ? (
      <a key="map" href={place.link} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
        Ver no mapa
      </a>
    ) : null,
  ];
}

function ActionError({ error }: { error?: string | null }) {
  return error ? (
    <p role="alert" className="text-sm leading-[18px] text-urgent">
      {error}
    </p>
  ) : null;
}

function AlertStatus({ resolved, resolvedAt, desktop }: { resolved: boolean; resolvedAt: string; desktop: boolean }) {
  const cls = desktop ? "h-9 text-base leading-[22px] font-semibold" : "h-7 gap-[6px]! text-sm leading-[18px] font-semibold";
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span key={resolved ? "r" : "a"} {...fade} className="flex shrink-0">
        {resolved ? (
          <Status tone="resolved" className={cls} dotSize={desktop ? 8 : 6}>
            Resolvido às {resolvedAt}
          </Status>
        ) : (
          <Status tone="urgent" live className={cls} dotSize={desktop ? 8 : 6}>
            Em andamento
          </Status>
        )}
      </motion.span>
    </AnimatePresence>
  );
}

const button =
  "flex h-touch items-center justify-center rounded-md bg-bg text-base leading-[22px] text-ink transition-colors duration-200 hover:bg-primary-soft cursor-pointer";

/** Paper-coloured band at the top: back link, title, status, actions. */
export function AlertHeader(p: HeaderProps) {
  if (p.desktop) {
    return (
      <section className="flex flex-wrap items-end justify-between gap-8 bg-paper px-16 pt-7 pb-8">
        <div className="flex min-w-0 flex-col gap-3">
          <Link to="/painel" className="flex w-fit items-center gap-2 text-base leading-[22px] font-bold text-ink">
            <BackArrow size={18} />
            Voltar ao painel
          </Link>
          <div className="flex flex-wrap items-baseline gap-x-5">
            <h1 className="font-display text-[44px] leading-tight font-semibold tracking-[-0.01em] text-ink">{p.title}</h1>
            <AlertStatus resolved={p.resolved} resolvedAt={p.resolvedAt} desktop />
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.p key={p.resolved ? "r" : "a"} {...fade} className="text-lg leading-[28px] text-ink">
              {p.resolved ? join([...placeParts(p.place), p.resolvedSummary]) : join([...placeParts(p.place), p.lead === undefined ? DEMO_LEAD : p.lead, p.ago.long])}
            </motion.p>
          </AnimatePresence>
        </div>
        <AnimatePresence initial={false}>
          {!p.resolved && (
            <motion.div key="actions" {...fade} className="flex shrink-0 flex-col items-end gap-2">
              <div className="flex items-center gap-3">
                <button type="button" disabled={p.busy} onClick={p.onFalseAlarm} className={`${button} px-5 font-bold disabled:opacity-60`}>
                  Falso alarme
                </button>
                <button type="button" disabled={p.busy} onClick={p.onResolve} className={`${button} px-5 font-bold disabled:opacity-60`}>
                  Marcar como resolvido
                </button>
                {p.onAck && (
                  <button type="button" disabled={p.busy} onClick={p.onAck} className="cursor-pointer rounded-md bg-urgent px-5 py-3 text-sm leading-5 font-bold text-white transition-colors hover:bg-[#B02318] disabled:opacity-60">
                    Estou indo
                  </button>
                )}
              </div>
              <ActionError error={p.error} />
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-[10px] bg-paper px-5 pt-4 pb-5">
      <Link to="/painel" className="flex w-fit items-center gap-[6px] text-sm leading-[18px] font-medium text-ink">
        <BackArrow size={16} />
        Painel
      </Link>
      <h1 className="font-display text-xl/tight font-semibold text-ink">{p.title}</h1>
      <div className="flex flex-wrap items-center gap-x-[10px]">
        <AlertStatus resolved={p.resolved} resolvedAt={p.resolvedAt} desktop={false} />
        <span className="text-sm leading-[18px] text-ink">{p.resolved ? join(placeParts(p.place)) : join([...placeParts(p.place), p.ago.short])}</span>
      </div>
      <AnimatePresence initial={false} mode="popLayout">
        {p.resolved ? (
          <motion.p key="summary" {...fade} className="text-sm leading-[18px] text-ink">
            {p.resolvedSummary}
          </motion.p>
        ) : (
          <motion.div key="actions" {...fade} className="flex flex-col gap-2 pt-[6px]">
            {p.onAck && (
              <button type="button" disabled={p.busy} onClick={p.onAck} className="w-full cursor-pointer rounded-md bg-urgent py-3 text-sm leading-5 font-semibold text-white disabled:opacity-60">
                Estou indo
              </button>
            )}
            <div className="flex gap-2">
              <button type="button" disabled={p.busy} onClick={p.onFalseAlarm} className={`${button} grow basis-0 font-medium disabled:opacity-60`}>
                Falso alarme
              </button>
              <button type="button" disabled={p.busy} onClick={p.onResolve} className={`${button} grow basis-0 font-medium disabled:opacity-60`}>
                Resolvido
              </button>
            </div>
            <ActionError error={p.error} />
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
