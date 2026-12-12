import type { ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { StageContext } from "./ui";

/**
 * The fall detail in the language of the recado scene (`agente/event-scene/scene.tsx`): one panel, the Nolie pill that
 * breathes while the alert is open, and the stages of the alert linked by lines that light up as each one is reached
 * (the wristband felt it → the Nolie asked him → the family is being told), closing on the SAMU call or on how it
 * ended. The stages hold the same cards as before (chart, triage, escalation): nothing the screen showed is dropped.
 */

export type StageState = "queued" | "working" | "done" | "alert";

const CHIP: Record<StageState, { text: string; cls: string }> = {
  queued: { text: "a seguir", cls: "bg-[#F2F1F4] text-ink-muted" },
  working: { text: "em andamento", cls: "bg-urgent-soft text-urgent" },
  alert: { text: "atenção", cls: "bg-urgent-soft text-urgent" },
  done: { text: "feito", cls: "bg-resolved-soft text-resolved" },
};

const BORDER: Record<StageState, string> = {
  queued: "border-rule",
  working: "border-urgent",
  alert: "border-[#F2B8B2]",
  done: "border-[#D6E9DC]",
};

const LINE: Record<StageState, string> = { queued: "#E6E2EC", working: "#C4281C", alert: "#C4281C", done: "#2F7D4F" };

export interface Stage {
  id: string;
  title: string;
  /** One line under the title: what this stage found, in plain words. */
  sub?: string;
  state: StageState;
  body: ReactNode;
}

const enterAt = (reduce: boolean | null, i: number) =>
  reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.5, ease: easeOutSoft, delay: 0.08 * i } };

/** The Nolie pill. It breathes (red) while the alert is open. */
function NoliePill({ open, line }: { open: boolean; line: string }) {
  const reduce = useReducedMotion();
  return (
    <div className="flex justify-center">
      <motion.div
        className={`flex items-center gap-3 rounded-full py-2 pr-6 pl-2 text-white transition-colors duration-500 ${open ? "bg-urgent" : "bg-ink"}`}
        animate={open && !reduce ? { boxShadow: ["0 0 0 0 rgba(196,40,28,0.40)", "0 0 0 14px rgba(196,40,28,0)"] } : { boxShadow: "0 0 0 0 rgba(0,0,0,0)" }}
        transition={open ? { duration: 1.6, repeat: Infinity, ease: "easeOut" } : { duration: 0.2 }}
      >
        <span aria-hidden className={`flex size-9 items-center justify-center rounded-full ${open ? "bg-white/20" : "bg-primary"}`}>
          <span className={`size-3 rounded-full ${open ? "bg-white" : "bg-ink"}`} />
        </span>
        <span className="flex flex-col">
          <span className="text-[16px] leading-5 font-semibold">Nolie</span>
          <span className="text-[13px] leading-4 text-white/80" aria-live="polite">{line}</span>
        </span>
      </motion.div>
    </div>
  );
}

/** The line between two stages: grey, filled with the next stage's colour once it is reached. */
function Link({ state, delay }: { state: StageState; delay: number }) {
  const reduce = useReducedMotion();
  const lit = state !== "queued";
  return (
    <div aria-hidden className="relative mx-auto h-7 w-[2px] rounded-full bg-rule">
      <motion.div
        className="absolute inset-0 origin-top rounded-full"
        style={{ background: LINE[state] }}
        initial={reduce ? false : { scaleY: 0 }}
        animate={{ scaleY: lit ? 1 : 0 }}
        transition={{ duration: reduce ? 0 : 0.5, ease: easeOutSoft, delay: reduce ? 0 : delay }}
      />
    </div>
  );
}

function StageCard({ stage, n }: { stage: Stage; n: number }) {
  const reduce = useReducedMotion();
  const chip = CHIP[stage.state];
  const working = stage.state === "working";
  return (
    <motion.article
      layout
      aria-label={`${stage.title}: ${chip.text}`}
      className={`relative flex h-full min-w-0 flex-col gap-4 rounded-[16px] border-2 bg-white p-4 transition-colors duration-300 md:p-6 ${BORDER[stage.state]} ${stage.state === "queued" ? "opacity-75" : ""}`}
      animate={working && !reduce ? { boxShadow: ["0 0 0 0 rgba(196,40,28,0.28)", "0 0 0 8px rgba(196,40,28,0)"] } : { boxShadow: "0 0 0 0 rgba(0,0,0,0)" }}
      transition={working ? { duration: 1.4, repeat: Infinity } : { duration: 0.2 }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span aria-hidden className={`flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ${stage.state === "done" ? "bg-resolved text-white" : working || stage.state === "alert" ? "bg-urgent text-white" : "bg-[#F2F1F4] text-ink-muted"}`}>
            {stage.state === "done" ? "✓" : n}
          </span>
          <div className="flex min-w-0 flex-col">
            <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em] text-ink">{stage.title}</h2>
            {stage.sub && <p className="text-[14px] leading-5 text-ink-muted">{stage.sub}</p>}
          </div>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={chip.text} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.2 }} className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs leading-[18px] font-medium ${chip.cls}`}>
            {chip.text}
          </motion.span>
        </AnimatePresence>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-[#F2F1F4]">
        {working ? (
          <motion.div className="h-full w-1/3 rounded-full bg-urgent" animate={reduce ? undefined : { x: ["-100%", "300%"] }} transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }} />
        ) : (
          <motion.div className={`h-full rounded-full ${stage.state === "done" ? "bg-resolved" : "bg-urgent"}`} initial={false} animate={{ width: stage.state === "queued" ? "0%" : "100%" }} transition={{ duration: 0.6, ease: easeOutSoft }} />
        )}
      </div>
      <StageContext.Provider value={true}>{stage.body}</StageContext.Provider>
    </motion.article>
  );
}

/** The closing block: the SAMU call while the alert is open, how it ended once it is closed. */
function Closing({ resolved, resolvedTitle, resolvedSummary }: { resolved: boolean; resolvedTitle: string; resolvedSummary: string }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={resolved ? "end" : "samu"}
        initial={reduce ? false : { opacity: 0, y: 16, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ type: "spring", stiffness: 260, damping: 22 }}
        role="status"
        className={`flex flex-col items-start gap-3 rounded-[16px] px-5 py-4 text-white md:flex-row md:items-center md:justify-between ${resolved ? "bg-ink" : "bg-urgent"}`}
      >
        {resolved ? (
          <div className="flex flex-col">
            <span className="text-[18px] leading-6 font-semibold md:text-[20px] md:leading-7">{resolvedTitle}</span>
            {resolvedSummary && <span className="font-serif text-[15px] text-white/80 italic">{resolvedSummary}</span>}
          </div>
        ) : (
          <>
            <div className="flex flex-col">
              <span className="text-[18px] leading-6 font-semibold md:text-[20px] md:leading-7">A família está sendo chamada.</span>
              <span className="font-serif text-[15px] text-white/85 italic">Se você acha que é grave, não espere a Nolie.</span>
            </div>
            <a href="tel:192" className="flex min-h-11 shrink-0 items-center justify-center rounded-full bg-white px-5 text-[15px] leading-5 font-semibold text-urgent transition-opacity duration-200 hover:opacity-90">
              Ligar para o SAMU 192
            </a>
          </>
        )}
      </motion.div>
    </AnimatePresence>
  );
}

export function FallScene({ stages, open, pillLine, resolvedTitle, resolvedSummary }: { stages: Stage[]; open: boolean; pillLine: string; resolvedTitle: string; resolvedSummary: string }) {
  const reduce = useReducedMotion();
  const pair = stages.slice(0, Math.min(2, stages.length - 1));
  const rest = stages.slice(pair.length);
  return (
    <motion.section {...enterAt(reduce, 0)} aria-labelledby="fall-scene-title" className="flex flex-col gap-0 rounded-[20px] border border-rule bg-white p-4 md:p-8">
      <h2 id="fall-scene-title" className="sr-only">O que a Nolie fez</h2>
      <motion.div {...enterAt(reduce, 1)}><NoliePill open={open} line={pillLine} /></motion.div>
      {/* What the wristband felt and what he answered sit side by side on a computer; the family's stage takes the width. */}
      {pair.length > 0 && (
        <>
          <Link state={pair[0]!.state} delay={0.15} />
          <div className={`grid gap-3 md:gap-0 ${pair.length === 2 ? "md:grid-cols-[1fr_32px_1fr]" : ""}`}>
            {pair.map((s, i) => (
              <div key={s.id} className="contents">
                {i === 1 && (
                  <>
                    <div className="md:hidden"><Link state={s.state} delay={0.27} /></div>
                    <div aria-hidden className="relative hidden items-center md:flex">
                      <div className="h-[2px] w-full rounded-full bg-rule" />
                      <motion.div className="absolute inset-x-0 h-[2px] origin-left rounded-full" style={{ background: LINE[s.state] }} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: s.state === "queued" ? 0 : 1 }} transition={{ duration: reduce ? 0 : 0.5, ease: easeOutSoft, delay: reduce ? 0 : 0.27 }} />
                    </div>
                  </>
                )}
                <motion.div {...enterAt(reduce, 2 + i)} className="min-w-0"><StageCard stage={s} n={i + 1} /></motion.div>
              </div>
            ))}
          </div>
        </>
      )}
      {rest.map((s, i) => (
        <div key={s.id} className="flex flex-col">
          <Link state={s.state} delay={0.39 + 0.12 * i} />
          <motion.div {...enterAt(reduce, 4 + i)}><StageCard stage={s} n={pair.length + i + 1} /></motion.div>
        </div>
      ))}
      <Link state={open ? "working" : "done"} delay={0.15 + 0.12 * stages.length} />
      <motion.div {...enterAt(reduce, 2 + stages.length)}>
        <Closing resolved={!open} resolvedTitle={resolvedTitle} resolvedSummary={resolvedSummary} />
      </motion.div>
      <p className="pt-4 text-xs leading-[18px] text-ink-muted">A Nolie avisa a família e orienta a ligar para o 192; ela não liga para o SAMU.</p>
    </motion.section>
  );
}
