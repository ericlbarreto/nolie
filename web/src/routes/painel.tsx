import { useState } from "react";
import { useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Stagger, StaggerItem, easeOutSoft } from "../components/motion";
import { demoActions, useDemo } from "../lib/demo-store";
import { ApiError, API_URL, apiPost, CAREGIVER_ID } from "../lib/api";
import { AgentCard } from "../features/painel/agent-card";
import { AlertCard } from "../features/painel/alert-card";
import { AllClearCard } from "../features/painel/all-clear-card";
import { DayTimeline } from "../features/painel/day-timeline";
import { InsightsCard } from "../features/painel/insights-card";
import { AutoHeight } from "../features/painel/motion-utils";
import {
  activeAlert,
  agentSummary,
  allClear,
  dayEvents,
  greeting,
  weeklyInsights,
  type ActiveAlert,
  type AgentSummary,
  type AllClearSummary,
  type DayEvent,
  type Greeting,
  type WeeklyInsights,
} from "../features/painel/data";
import { useOverview, usePainelLive, useTimeline, useVoiceDay } from "../features/painel/live";
import { actionError, agentSummaryFrom, alertFrom, allClearFrom, dayEventsFrom, greetingFrom, timelineErrorCopy, weeklyInsightsFrom } from "../features/painel/map";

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

interface PainelViewProps {
  greeting: Greeting;
  active: boolean;
  alert: ActiveAlert;
  startedAt: string;
  allClear: AllClearSummary;
  events: DayEvent[];
  /** False while the timeline loads, so "Nada registrado hoje." never flashes. */
  timelineReady?: boolean;
  timelineError?: boolean;
  /** `null` hides the card (the voice side is off or has nothing yet). */
  agent: AgentSummary | null;
  insights: WeeklyInsights | null;
  onFalseAlarm: () => void;
  /** Shown when "Falso alarme" fails. */
  actionError?: string | null;
}

function PainelView({ greeting, active, alert: activeAlertData, startedAt, allClear, events, timelineReady = true, timelineError = false, agent, insights, onFalseAlarm, actionError: failure }: PainelViewProps) {
  const reduce = useReducedMotion();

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
        {failure && (
          <p role="alert" className="pb-2 text-sm leading-[18px] text-urgent">
            {failure}
          </p>
        )}
        <AutoHeight>
          <AnimatePresence mode="popLayout" initial={false}>
            {active ? (
              <motion.div key="alerta" {...swap}>
                <AlertCard alert={activeAlertData} startedAt={startedAt} onFalseAlarm={onFalseAlarm} />
              </motion.div>
            ) : (
              <motion.div key="tudo-bem" {...swap}>
                <AllClearCard data={allClear} />
              </motion.div>
            )}
          </AnimatePresence>
        </AutoHeight>
      </StaggerItem>

      <div className="flex flex-col pb-6 md:flex-row md:flex-wrap md:items-start md:gap-10 md:px-16 md:pt-10 md:pb-12 xl:flex-nowrap">
        <StaggerItem className="px-5 pt-8 pb-2 md:basis-full md:p-0 xl:min-w-[260px] xl:grow-[1.2] xl:basis-0">
          {timelineReady && <DayTimeline events={events} alertActive={active} />}
          {timelineErrorCopy(timelineError) && <p className="text-sm text-muted-foreground">{timelineErrorCopy(timelineError)}</p>}
        </StaggerItem>
        {agent && (
          <StaggerItem className="mx-4 mt-4 md:m-0 md:grow md:basis-0">
            <AgentCard data={agent} />
          </StaggerItem>
        )}
        {insights && (
          <StaggerItem className="mx-4 mt-4 md:m-0 md:grow md:basis-0">
            <InsightsCard data={insights} />
          </StaggerItem>
        )}
      </div>
    </Stagger>
  );
}

function DemoPainel() {
  const { active, startedAt, clearForced } = useAlertActive();
  const onFalseAlarm = () => {
    clearForced();
    demoActions.falseAlarm();
  };
  return (
    <PainelView
      greeting={greeting}
      active={active}
      alert={activeAlert}
      startedAt={startedAt}
      allClear={allClear}
      events={dayEvents}
      agent={agentSummary}
      insights={weeklyInsights}
      onFalseAlarm={onFalseAlarm}
    />
  );
}

/** The Painel on the server's data. `?estado=` still forces a state for screenshots. */
function LivePainel() {
  usePainelLive();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const forced = params.get("estado");
  const overview = useOverview();
  const timeline = useTimeline();
  const voice = useVoiceDay();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (overview.isError && !overview.data) {
    return <p className="px-5 py-10 text-base text-ink md:px-16">Não deu para carregar o painel. Tente de novo em instantes.</p>;
  }
  if (!overview.data) return <p className="px-5 py-10 text-base text-ink-muted md:px-16">Carregando o painel…</p>;

  const o = overview.data;
  const now = new Date();
  const incident = o.active_incident;
  const names = Object.fromEntries(o.members.map((m) => [m.caregiver_id, m.name]));
  const active = forced === "alerta" ? true : forced === "tudo-bem" ? false : !!incident;

  const onFalseAlarm = async () => {
    if (!incident || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await apiPost(`/api/incidents/${incident.id}/false-alarm`, { caregiver_id: CAREGIVER_ID });
    } catch (e) {
      setFailure(actionError(e instanceof ApiError ? e.status : 0));
    } finally {
      setBusy(false);
      // On success and on a conflict alike, the screen shows what the server holds.
      await qc.invalidateQueries({ queryKey: ["painel"] });
    }
  };

  return (
    <PainelView
      greeting={greetingFrom(o, names[CAREGIVER_ID] ?? "", now)}
      active={active}
      alert={incident ? alertFrom(incident, names, now) : activeAlert}
      startedAt={incident?.opened_at ?? now.toISOString()}
      allClear={allClearFrom(voice?.messages, voice?.tasks, now, timeline.data ? timeline.data.items.length : timeline.isError ? "error" : null)}
      events={timeline.data ? dayEventsFrom(timeline.data, voice?.messages) : []}
      timelineReady={!!timeline.data}
      timelineError={timeline.isError && !timeline.data}
      agent={voice ? agentSummaryFrom(voice.messages, voice.tasks) : null}
      insights={voice ? weeklyInsightsFrom(voice.insights, voice.tasks) : null}
      onFalseAlarm={() => void onFalseAlarm()}
      actionError={failure}
    />
  );
}

export default function Painel() {
  return API_URL ? <LivePainel /> : <DemoPainel />;
}
