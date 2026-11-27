import { useState } from "react";
import { Link } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { EscalationTimeline } from "./alert-card";
import type { ActiveAlert, AllClearSummary } from "./data";
import { agoLabel, useMinutesSince } from "./motion-utils";

const dot: Record<"done" | "current" | "next", string> = {
  done: "bg-primary",
  current: "bg-[#FF6B5E] shadow-[0_0_0_4px_rgba(255,107,94,0.25)]",
  next: "border-2 border-[#6E6680]",
};

/**
 * The open alert as one dark strip. The chevron grows the same card downwards (description, the full
 * escalation and "Falso alarme"); it never swaps cards, so opening and closing glide both ways.
 */
export function AlertStrip({ alert, startedAt, onFalseAlarm }: { alert: ActiveAlert; startedAt: string; onFalseAlarm: () => void }) {
  const reduce = useReducedMotion();
  const minutes = useMinutesSince(startedAt);
  const [open, setOpen] = useState(false);
  const t = { duration: reduce ? 0 : 0.45, ease: easeOutSoft };

  return (
    <section aria-label="Alerta ativo" className="flex flex-col rounded-lg bg-ink px-5 py-5 md:pr-6 md:pl-7">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-8">
        <div className="flex shrink-0 flex-col gap-1 md:w-[260px]">
          <span className="flex items-center gap-2 text-[13px] leading-4 text-[#FF8A7F]">
            <span className="dot-ping relative flex size-2.5 rounded-full bg-[#FF6B5E] text-[#FF6B5E]" />
            {alert.clock} · {agoLabel(minutes)}
          </span>
          <motion.span
            initial={false}
            animate={{ fontSize: open ? "28px" : "22px", lineHeight: open ? "34px" : "28px" }}
            transition={t}
            className="font-semibold tracking-[-0.02em] text-white"
          >
            {alert.title}
          </motion.span>
        </div>

        {/* The compact steps stay in place (no jump) and fade out while the full list is open. */}
        <motion.ol
          initial={false}
          animate={{ opacity: open ? 0 : 1, y: open ? -4 : 0 }}
          transition={{ duration: reduce ? 0 : 0.25, ease: easeOutSoft }}
          aria-hidden={open}
          className={`m-0 hidden min-w-0 flex-1 list-none items-start p-0 md:flex ${open ? "pointer-events-none" : ""}`}
          aria-label="Quem está sendo avisado"
        >
          {alert.steps.map((s, i) => {
            const last = i === alert.steps.length - 1;
            return (
              <li key={s.id} className={`flex min-w-0 flex-col gap-1.5 ${last ? "w-[120px] shrink-0" : "flex-1"}`}>
                <span className="flex items-center">
                  <span className={`size-2.5 shrink-0 rounded-full ${dot[s.state]}`} />
                  {!last && <span className={`h-0 flex-1 border-t-2 ${s.state === "done" ? "border-primary" : "border-dashed border-[#6E6680]"}`} />}
                </span>
                <span className={`truncate pr-3 text-[13px] leading-4 ${s.state === "current" ? "font-medium text-white" : s.state === "next" ? "text-[#9A93A8]" : "text-[#CFC8DA]"}`}>{s.title}</span>
              </li>
            );
          })}
        </motion.ol>

        <div className="flex shrink-0 items-center gap-2">
          <Link to={`/alerta/${alert.id}`} className="flex grow items-center justify-center rounded-md bg-white px-4 py-2.5 text-sm leading-5 font-medium text-ink transition-colors hover:bg-primary-soft md:grow-0">
            Ver detalhes
          </Link>
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? "Recolher alerta" : "Abrir alerta"}
            onClick={() => setOpen((o) => !o)}
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[#4A4458] text-white transition-colors hover:bg-white/10"
          >
            <motion.svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden initial={false} animate={{ rotate: open ? 180 : 0 }} transition={t}>
              <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </motion.svg>
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="mais"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1, transition: { height: t, opacity: { duration: reduce ? 0 : 0.3, delay: reduce ? 0 : 0.1 } } }}
            exit={{ height: 0, opacity: 0, transition: { height: { ...t, duration: reduce ? 0 : 0.35 }, opacity: { duration: reduce ? 0 : 0.15 } } }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-6 pt-5 md:gap-7">
              <div className="flex flex-col gap-1">
                <p className="text-base leading-[26px] text-[#C9C4D3]">{alert.description}</p>
                {alert.place && <p className="text-[14px] leading-5 text-[#A9A3B5]">{alert.place.text}</p>}
              </div>
              <EscalationTimeline steps={alert.steps} />
              <div>
                <button
                  type="button"
                  onClick={onFalseAlarm}
                  className="cursor-pointer rounded-md border border-white/30 px-[22px] py-3 text-sm leading-5 font-medium text-white transition-colors hover:bg-white/10"
                >
                  Falso alarme
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/** No open alert: one calm line with the day's summary. */
export function CalmStrip({ data }: { data: AllClearSummary }) {
  return (
    <section aria-label="Sem alerta" className="flex flex-col gap-1 rounded-lg bg-resolved-soft px-5 py-4 md:flex-row md:items-center md:gap-3.5">
      <span className="flex items-center gap-2.5">
        <span className="size-2.5 shrink-0 rounded-full bg-resolved shadow-[0_0_0_5px_rgba(47,125,79,0.15)]" />
        <span className="text-base leading-[22px] font-semibold text-ink">Tudo tranquilo agora</span>
      </span>
      <span className="text-sm leading-5 text-ink-muted md:flex-1">{data.summary}</span>
      <span className="text-[13px] leading-4 text-ink-muted">{data.meta}</span>
    </section>
  );
}
