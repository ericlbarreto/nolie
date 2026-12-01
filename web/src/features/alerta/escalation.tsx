import { useEffect, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import type { EscalationRow, RowState } from "./data";
import { useCard } from "./ui";

const rowBg: Record<RowState, string> = {
  done: "rgba(253, 237, 235, 0)",
  upcoming: "rgba(253, 237, 235, 0)",
  current: "#fdedeb", // urgent-soft
  resolved: "#eef6f0", // resolved-soft
};

const timeColor: Record<RowState, string> = {
  done: "text-ink",
  upcoming: "text-ink-muted",
  current: "text-urgent",
  resolved: "text-resolved",
};
const titleColor = timeColor;
const detailColor: Record<RowState, string> = {
  done: "text-ink-muted",
  upcoming: "text-ink-muted",
  current: "text-ink",
  resolved: "text-ink",
};

function Check({ bg }: { bg: string }) {
  return (
    <span className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full ${bg}`}>
      <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden>
        <path d="M5 12l5 5 9-10" fill="none" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function Icon({ state }: { state: RowState }) {
  if (state === "done") return <Check bg="bg-primary-strong" />;
  if (state === "resolved") return <Check bg="bg-resolved" />;
  if (state === "current") return <span className="mt-0.5 size-4 shrink-0 rounded-full border-[3px] border-urgent" />;
  return <span className="mt-0.5 size-4 shrink-0 rounded-full border-2 border-dashed border-rule" />;
}

const stateLabel: Record<RowState, string> = {
  done: "feito",
  current: "em andamento",
  upcoming: "próximo passo",
  resolved: "resolvido",
};

function Row({ row, index, entering, large }: { row: EscalationRow; index: number; entering: boolean; large: boolean }) {
  const reduce = useReducedMotion();
  const ruled = row.state === "done" || row.state === "upcoming";
  const delay = entering ? 0.15 + index * 0.12 : 0;
  const weight = row.state === "upcoming" ? "font-medium" : "font-semibold";

  return (
    <motion.li
      layout={reduce ? false : "position"}
      initial={reduce ? false : entering ? { opacity: 0, y: 8 } : { opacity: 0, height: 0 }}
      animate={{ opacity: 1, y: 0, height: "auto", backgroundColor: rowBg[row.state] }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
      transition={{ duration: 0.45, ease: easeOutSoft, delay }}
      className="relative -mx-3 overflow-hidden rounded-md"
    >
      <motion.span
        aria-hidden
        className="absolute top-0 right-3 left-3 h-px origin-left bg-rule"
        initial={reduce ? false : { scaleX: 0 }}
        animate={{ scaleX: 1, opacity: ruled ? 1 : 0 }}
        transition={{ duration: 0.5, ease: easeOutSoft, delay: delay + 0.08 }}
      />
      <div className="flex gap-3 p-3">
        <span
          className={`shrink-0 font-semibold tabular-nums ${large ? "w-[52px] text-base leading-[22px]" : "w-11 text-[14px] leading-5"} transition-colors duration-500 ${timeColor[row.state]}`}
        >
          {row.time}
        </span>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={row.state}
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{ duration: 0.25, ease: easeOutSoft }}
            className="flex shrink-0"
          >
            <Icon state={row.state} />
          </motion.span>
        </AnimatePresence>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={row.title}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: easeOutSoft }}
            className="flex grow basis-0 flex-col gap-[2px]"
          >
            <span className={`${large ? "text-base leading-[22px]" : "text-[15px] leading-5"} ${weight} ${titleColor[row.state]}`}>
              {row.title}
              <span className="sr-only">, {stateLabel[row.state]}</span>
            </span>
            <span className={`${large ? "text-sm" : "text-[13px]"} leading-[18px] ${detailColor[row.state]}`}>{row.detail}</span>
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.li>
  );
}

/** "Quem já foi avisado": the escalation, one row per step. */
/**
 * `large`: the bigger type of the wristband's phone screen (`pulseira/screens.tsx`), read by the older person.
 * The family's fall detail uses the default, the same scale as the recado and task detail pages.
 */
export function Escalation({ rows, large = false }: { rows: EscalationRow[]; large?: boolean }) {
  const { card, h2 } = useCard();
  // Rows present on first render come in one after another; later ones just expand.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  const entering = !mounted.current;

  return (
    <section className={large ? "flex flex-col gap-3 rounded-lg bg-paper p-5" : card}>
      <h2 className={large ? "font-display text-[20px] leading-[26px] font-semibold text-ink" : h2}>Quem já foi avisado</h2>
      <ul className="flex flex-col gap-1">
        <AnimatePresence initial={true}>
          {rows.map((row, i) => (
            <Row key={row.id} row={row} index={i} entering={entering} large={large} />
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}
