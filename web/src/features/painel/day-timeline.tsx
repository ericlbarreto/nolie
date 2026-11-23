import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import type { DayEvent } from "./data";

const timeTone: Record<DayEvent["tone"], string> = {
  urgent: "font-semibold text-urgent",
  default: "text-ink-muted",
  muted: "text-ink-muted",
};
const textTone: Record<DayEvent["tone"], string> = {
  urgent: "text-urgent md:font-medium",
  default: "text-ink",
  muted: "text-ink-muted",
};

/** "O dia do Seu José": today's events, newest first. */
export function DayTimeline({ events, alertActive }: { events: DayEvent[]; alertActive: boolean }) {
  const reduce = useReducedMotion();
  const visible = events.filter((e) => alertActive || !e.alertOnly);

  return (
    <section aria-labelledby="dia-titulo" className="flex flex-col">
      <div className="pb-3">
        <h2
          id="dia-titulo"
          className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]"
        >
          O dia do Seu José
        </h2>
      </div>
      {visible.length === 0 && <p className="border-t border-rule py-3 text-sm leading-[22px] text-ink-muted">Nada registrado hoje.</p>}
      <ul className="m-0 list-none p-0">
        <AnimatePresence initial={false}>
          {visible.map((e) => (
            <motion.li
              key={e.id}
              initial={reduce ? false : { opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0 }}
              animate={{ opacity: 1, height: "auto", paddingTop: 12, paddingBottom: 12 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0 }}
              transition={{ duration: 0.4, ease: easeOutSoft }}
              className="flex gap-4 overflow-hidden border-t border-rule py-3 transition-colors duration-200 hover:bg-paper"
            >
              <span className={`w-12 shrink-0 text-sm leading-[22px] ${timeTone[e.tone]}`}>{e.time}</span>
              <span className={`text-sm leading-[22px] ${textTone[e.tone]}`}>{e.text}</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}
