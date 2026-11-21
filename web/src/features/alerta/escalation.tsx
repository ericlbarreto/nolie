import { useEffect, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import type { EscalationRow, RowState } from "./data";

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
    <span className={`flex size-5 shrink-0 items-center justify-center rounded-full ${bg}`}>
      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden>
        <path d="M5 12l5 5 9-10" fill="none" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function Icon({ state }: { state: RowState }) {
  if (state === "done") return <Check bg="bg-primary-strong" />;
  if (state === "resolved") return <Check bg="bg-resolved" />;
  if (state === "current") return <span className="size-5 shrink-0 rounded-full border-4 border-urgent" />;
  return <span className="size-5 shrink-0 rounded-full border-2 border-dashed border-rule" />;
}

const stateLabel: Record<RowState, string> = {
  done: "feito",
  current: "em andamento",
  upcoming: "próximo passo",
  resolved: "resolvido",
};

function Row({ row, desktop, index, entering }: { row: EscalationRow; desktop: boolean; index: number; entering: boolean }) {
  const reduce = useReducedMotion();
  const ruled = row.state === "done" || row.state === "upcoming";
  const delay = entering ? 0.15 + index * 0.12 : 0;
  const weight = row.state === "upcoming" || !desktop ? "font-semibold" : "font-bold";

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
      <div className="flex gap-[14px] p-3">
        <span
          className={`w-[52px] shrink-0 font-display text-base leading-[22px] font-semibold transition-colors duration-500 ${timeColor[row.state]}`}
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
            <span className={`text-base leading-[22px] ${weight} ${titleColor[row.state]}`}>
              {row.title}
              <span className="sr-only">, {stateLabel[row.state]}</span>
            </span>
            <span className={`text-sm leading-[18px] ${detailColor[row.state]}`}>{row.detail}</span>
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.li>
  );
}

/** "Quem já foi avisado": the escalation, one row per step. */
export function Escalation({ rows, desktop }: { rows: EscalationRow[]; desktop: boolean }) {
  // Rows present on first render come in one after another; later ones just expand.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  const entering = !mounted.current;

  return (
    <section className={`flex flex-col gap-1 rounded-lg bg-paper ${desktop ? "p-7" : "p-5"}`}>
      <div className="pb-3">
        <h2
          className={
            desktop
              ? "font-display text-xl leading-[34px] font-bold text-ink"
              : "font-display text-[20px] leading-[26px] font-semibold text-ink"
          }
        >
          Quem já foi avisado
        </h2>
      </div>
      <ul className="flex flex-col gap-1">
        <AnimatePresence initial={true}>
          {rows.map((row, i) => (
            <Row key={row.id} row={row} desktop={desktop} index={i} entering={entering} />
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}
