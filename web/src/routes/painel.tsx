import { useSearchParams } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Stagger, StaggerItem, easeOutSoft } from "../components/motion";
import { demoActions, useDemo } from "../lib/demo-store";
import { AgentCard } from "../features/painel/agent-card";
import { AlertCard } from "../features/painel/alert-card";
import { AllClearCard } from "../features/painel/all-clear-card";
import { DayTimeline } from "../features/painel/day-timeline";
import { InsightsCard } from "../features/painel/insights-card";
import { AutoHeight } from "../features/painel/motion-utils";
import { activeAlert, agentSummary, allClear, dayEvents, greeting, weeklyInsights } from "../features/painel/data";

/** `?estado=alerta` / `?estado=tudo-bem` force a state (for screenshots). */
function useAlertActive() {
  const [params, setParams] = useSearchParams();
  const { incident, startedAt } = useDemo();
  const forced = params.get("estado");
  const active = forced === "alerta" ? true : forced === "tudo-bem" ? false : incident === "active";
  const clearForced = () => {
    if (!forced) return;
    const next = new URLSearchParams(params);
    next.delete("estado");
    setParams(next, { replace: true });
  };
  return { active, startedAt, clearForced };
}

export default function Painel() {
  const { active, startedAt, clearForced } = useAlertActive();
  const reduce = useReducedMotion();

  const onFalseAlarm = () => {
    clearForced();
    demoActions.falseAlarm();
  };

  const swap = {
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0 },
    transition: { duration: reduce ? 0 : 0.4, ease: easeOutSoft },
  };

  return (
    <Stagger gap={0.08} className="flex flex-col">
      <StaggerItem className="flex flex-col gap-[6px] px-5 pt-6 pb-5 md:flex-row md:items-baseline md:justify-between md:gap-6 md:px-16 md:pt-8 md:pb-6">
        <h1 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-ink md:text-2xl md:leading-[38px] md:tracking-[-0.025em]">
          {greeting.title}
        </h1>
        <p className="text-[14px] leading-5 text-ink-muted md:text-sm">
          <span className="md:hidden">{greeting.metaShort}</span>
          <span className="hidden md:inline">{greeting.meta}</span>
        </p>
      </StaggerItem>

      <StaggerItem className="mx-4 md:mx-16">
        <AutoHeight>
          <AnimatePresence mode="popLayout" initial={false}>
            {active ? (
              <motion.div key="alerta" {...swap}>
                <AlertCard alert={activeAlert} startedAt={startedAt} onFalseAlarm={onFalseAlarm} />
              </motion.div>
            ) : (
              <motion.div key="tudo-bem" {...swap}>
                <AllClearCard data={allClear} />
              </motion.div>
            )}
          </AnimatePresence>
        </AutoHeight>
      </StaggerItem>

      <div className="flex flex-col pb-6 md:flex-row md:flex-wrap md:items-start md:gap-10 md:px-16 md:pt-10 md:pb-12 lg:flex-nowrap">
        <StaggerItem className="px-5 pt-8 pb-2 md:basis-full md:p-0 lg:grow-[1.2] lg:basis-0">
          <DayTimeline events={dayEvents} alertActive={active} />
        </StaggerItem>
        <StaggerItem className="mx-4 mt-4 md:m-0 md:grow md:basis-0">
          <AgentCard data={agentSummary} />
        </StaggerItem>
        <StaggerItem className="mx-4 mt-4 md:m-0 md:grow md:basis-0">
          <InsightsCard data={weeklyInsights} />
        </StaggerItem>
      </div>
    </Stagger>
  );
}
