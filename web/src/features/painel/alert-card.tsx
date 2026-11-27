import { Link } from "react-router";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { Status } from "../../components/brand";
import { easeOutSoft } from "../../components/motion";
import type { ActiveAlert, EscalationStep } from "./data";
import { agoLabel, useMinutesSince } from "./motion-utils";

const STEP_GAP = 0.12;
const START = 0.35;

/** Dark card for an active fall alert, with the 4-step escalation. */
export function AlertCard({
  alert,
  startedAt,
  onFalseAlarm,
}: {
  alert: ActiveAlert;
  startedAt: string;
  onFalseAlarm: () => void;
}) {
  const minutes = useMinutesSince(startedAt);

  const actions = (
    <>
      <Link
        to={`/alerta/${alert.id}`}
        className="flex h-[52px] grow basis-0 items-center justify-center rounded-[10px] bg-white text-[16px] leading-[22px] font-medium whitespace-pre text-ink transition-colors duration-200 hover:bg-primary-soft md:h-auto md:grow-0 md:basis-auto md:px-[22px] md:py-[14px] md:leading-5"
      >
        Ver detalhes
      </Link>
      <button
        type="button"
        onClick={onFalseAlarm}
        className="flex h-[52px] grow basis-0 cursor-pointer items-center justify-center rounded-[10px] border border-ink-muted bg-transparent text-[16px] leading-[22px] font-medium whitespace-pre text-white transition-colors duration-200 hover:bg-white/10 md:h-auto md:grow-0 md:basis-auto md:border-white/30 md:px-[22px] md:py-[14px] md:leading-5"
      >
        Falso alarme
      </button>
    </>
  );

  return (
    <section
      aria-label="Alerta ativo"
      className="flex flex-col gap-5 rounded-[16px] bg-ink px-5 py-6 md:gap-7 md:px-[36px] md:py-8"
    >
      <div className="flex items-start justify-between gap-8">
        <div className="flex flex-col gap-2 md:gap-[6px]">
          <Status
            tone="urgent"
            live
            className="text-[14px] leading-5 font-medium text-[#FF8A80]! md:text-sm md:text-[#FF8A7E]! [&>span:first-child]:bg-[#FF6B5E] [&>span:first-child]:size-2! md:[&>span:first-child]:size-[10px]!"
          >
            {alert.clock} · {agoLabel(minutes)}
          </Status>
          <h2 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-white md:text-3xl md:leading-[44px] md:tracking-tight">
            {alert.title}
          </h2>
          <p className="text-[16px] leading-[22px] text-[#C9C4D3] md:text-base md:leading-[26px]">{alert.description}</p>
          {alert.place && <p className="text-[14px] leading-5 text-[#C9C4D3]">{alert.place.text}</p>}
        </div>
        <div className="hidden shrink-0 gap-[10px] md:flex">{actions}</div>
      </div>

      <EscalationTimeline steps={alert.steps} />

      <div className="flex gap-[10px] md:hidden">{actions}</div>
    </section>
  );
}

function useStepVariants() {
  const reduce = useReducedMotion();
  const dot: Variants = {
    off: reduce ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.4 },
    on: (i: number) => ({
      opacity: 1,
      scale: 1,
      transition: { duration: 0.3, ease: easeOutSoft, delay: START + i * STEP_GAP },
    }),
  };
  const text: Variants = {
    off: reduce ? { opacity: 1 } : { opacity: 0, y: 4 },
    on: (i: number) => ({
      opacity: 1,
      y: 0,
      transition: { duration: 0.35, ease: easeOutSoft, delay: START + i * STEP_GAP + 0.05 },
    }),
  };
  const lineX: Variants = {
    off: reduce ? { clipPath: "inset(0 0% 0 0)" } : { clipPath: "inset(0 100% 0 0)" },
    on: (i: number) => ({
      clipPath: "inset(0 0% 0 0)",
      transition: { duration: 0.3, ease: "easeOut", delay: START + i * STEP_GAP + 0.06 },
    }),
  };
  const lineY: Variants = {
    off: reduce ? { clipPath: "inset(0 0 0% 0)" } : { clipPath: "inset(0 0 100% 0)" },
    on: (i: number) => ({
      clipPath: "inset(0 0 0% 0)",
      transition: { duration: 0.3, ease: "easeOut", delay: START + i * STEP_GAP + 0.06 },
    }),
  };
  return { dot, text, lineX, lineY };
}

function StepDot({ state, size }: { state: EscalationStep["state"]; size: "sm" | "lg" }) {
  if (state === "next") {
    return (
      <span
        className={`block shrink-0 rounded-full border-2 ${
          size === "lg" ? "size-[14px] border-[#6E6880]" : "size-2 border-[#7D7789]"
        }`}
      />
    );
  }
  if (state === "current") {
    return (
      <span
        className={`dot-ping relative block shrink-0 rounded-full bg-[#FF6B5E] text-[#FF6B5E] ${
          size === "lg" ? "size-[14px] shadow-[0_0_0_6px_#FF6B5E40]" : "size-3 shadow-[0_0_0_4px_#FF6B5E40]"
        }`}
      />
    );
  }
  return <span className={`block shrink-0 rounded-full bg-primary ${size === "lg" ? "size-[14px]" : "size-3"}`} />;
}

/** Escalation steps: horizontal on desktop, vertical on phones. Fills in step by step. */
export function EscalationTimeline({ steps }: { steps: EscalationStep[] }) {
  const v = useStepVariants();
  return (
    <>
      {/* Desktop: four columns with a connecting line. */}
      <motion.ol initial="off" animate="on" aria-label="Escalonamento" className="m-0 hidden list-none p-0 md:flex">
        {steps.map((step, i) => {
          const last = i === steps.length - 1;
          return (
            <li key={step.id} className="flex grow basis-0 flex-col gap-[10px]">
              <div className="flex items-center">
                <motion.span custom={i} variants={v.dot} className="block">
                  <StepDot state={step.state} size="lg" />
                </motion.span>
                {!last && (
                  <motion.span
                    custom={i}
                    variants={v.lineX}
                    className={`block h-[2px] grow basis-0 ${
                      step.state === "current"
                        ? "bg-[repeating-linear-gradient(90deg,#6E6880_0px,#6E6880_8px,transparent_8px,transparent_14px)]"
                        : "bg-primary"
                    }`}
                  />
                )}
              </div>
              <motion.div custom={i} variants={v.text} className="flex flex-col gap-[10px]">
                <span className={`text-sm leading-5 font-medium ${step.state === "next" ? "text-[#C9C4D3]" : "text-white"}`}>
                  {step.title}
                </span>
                <span className="text-[14px] leading-[18px] text-[#A9A3B5]">{step.detail}</span>
              </motion.div>
            </li>
          );
        })}
      </motion.ol>

      {/* Phone: vertical list. */}
      <motion.ol initial="off" animate="on" aria-label="Escalonamento" className="m-0 flex list-none flex-col p-0 md:hidden">
        {steps.map((step, i) => {
          const last = i === steps.length - 1;
          return (
            <li key={step.id} className="flex gap-[14px]">
              <div className="flex w-3 shrink-0 flex-col items-center">
                <motion.span custom={i} variants={v.dot} className="mt-1 block">
                  <StepDot state={step.state} size="sm" />
                </motion.span>
                {!last && (
                  <motion.span
                    custom={i}
                    variants={v.lineY}
                    className={`block grow ${
                      step.state === "current" ? "w-0 border-l-2 border-dashed border-ink-muted" : "w-[2px] bg-primary"
                    }`}
                  />
                )}
              </div>
              <motion.div custom={i} variants={v.text} className={`flex flex-col gap-[2px] ${last ? "" : "pb-4"}`}>
                <span className={`text-sm leading-5 font-medium ${step.state === "next" ? "text-[#C9C4D3]" : "text-white"}`}>
                  {step.title}
                </span>
                <span className="text-[14px] leading-5 text-[#A59FB0]">{step.detail}</span>
              </motion.div>
            </li>
          );
        })}
      </motion.ol>
    </>
  );
}
