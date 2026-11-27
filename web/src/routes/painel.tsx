import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Stagger, StaggerItem, easeOutSoft } from "../components/motion";
import { demoActions, useDemo } from "../lib/demo-store";
import { ApiError, API_URL, apiPost, CAREGIVER_ID } from "../lib/api";
import { AlertStrip, CalmStrip } from "../features/painel/alert-strip";
import { AgentFab } from "../features/painel/agent-fab";
import { CalendarPopover } from "../features/painel/calendar-popover";
import { DayTimeline } from "../features/painel/day-timeline";
import { HomeTimeline } from "../features/painel/home-timeline";
import { dayLabel, shiftDate, spDate, type TimelineItem } from "../features/painel/home-layout";
import { WeekNumbers, type WeekNumber } from "../features/painel/week-numbers";
import {
  activeAlert,
  allClear,
  dayEvents,
  greeting,
  type ActiveAlert,
  type AllClearSummary,
  type DayEvent,
  type Greeting,
} from "../features/painel/data";
import { useDayMessages, useOverview, usePainelLive, useTimeline, useVoiceDay, useWeekMessages } from "../features/painel/live";
import { actionError, alertFrom, allClearFrom, greetingFrom, timelineErrorCopy, timelineItemsFrom, weekNumbersFrom } from "../features/painel/map";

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

/** The day shown, kept in `?dia=YYYY-MM-DD` so a reload or a shared link opens the same day. */
function useSelectedDay(today: string) {
  const [params, setParams] = useSearchParams();
  const raw = params.get("dia");
  const selected = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && raw <= today ? raw : today;
  const select = (date: string) => {
    const next = new URLSearchParams(params);
    if (date === today) next.delete("dia");
    else next.set("dia", date);
    setParams(next, { replace: true });
  };
  return [selected, select] as const;
}

/** Phones keep the vertical list: the same badges, newest first. */
const listEvents = (items: TimelineItem[]): DayEvent[] =>
  [...items]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map((i) => ({ id: i.id, time: i.time, text: i.kind === "recado" ? `Recado: ${i.text}` : i.text, tone: i.kind === "alerta" ? (i.open ? "urgent" : "muted") : "default" }));

interface PainelViewProps {
  greeting: Greeting;
  active: boolean;
  alert: ActiveAlert;
  startedAt: string;
  allClear: AllClearSummary;
  items: TimelineItem[];
  today: string;
  selected: string;
  onSelectDay: (date: string) => void;
  /** Days with something recorded: the calendar's dots. */
  marked: ReadonlySet<string>;
  numbers: WeekNumber[];
  /** False while the day loads, so "Nada registrado" never flashes. */
  timelineReady?: boolean;
  timelineError?: boolean;
  onFalseAlarm: () => void;
  /** Shown when "Falso alarme" fails. */
  actionError?: string | null;
}

function Arrow({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
      <path d={dir === "left" ? "M12 5l-5 5 5 5" : "M8 5l5 5-5 5"} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PainelView(p: PainelViewProps) {
  const reduce = useReducedMotion();
  const isToday = p.selected === p.today;
  const swap = {
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0 },
    transition: { duration: reduce ? 0 : 0.4, ease: easeOutSoft },
  };
  const errorCopy = timelineErrorCopy(!!p.timelineError);

  return (
    <>
      <Stagger gap={0.08} className="flex flex-col pb-10">
        <StaggerItem className="flex flex-col gap-[6px] px-5 pt-6 pb-5 md:flex-row md:items-baseline md:justify-between md:gap-6 md:px-16 md:pt-8 md:pb-6">
          <h1 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-ink md:text-2xl md:leading-[38px] md:tracking-[-0.025em]">{p.greeting.title}</h1>
          <p className="text-[14px] leading-5 text-ink-muted md:text-sm">
            <span className="md:hidden">{p.greeting.metaShort}</span>
            <span className="hidden md:inline">{p.greeting.meta}</span>
          </p>
        </StaggerItem>

        <StaggerItem className="mx-4 md:mx-16">
          {p.actionError && (
            <p role="alert" className="pb-2 text-sm leading-[18px] text-urgent">
              {p.actionError}
            </p>
          )}
          <AnimatePresence mode="popLayout" initial={false}>
            {p.active ? (
              <motion.div key="alerta" {...swap}>
                <AlertStrip alert={p.alert} startedAt={p.startedAt} onFalseAlarm={p.onFalseAlarm} />
              </motion.div>
            ) : (
              <motion.div key="tudo-bem" {...swap}>
                <CalmStrip data={p.allClear} />
              </motion.div>
            )}
          </AnimatePresence>
        </StaggerItem>

        <StaggerItem className="flex flex-col gap-5 px-5 pt-10 md:gap-7 md:px-16 md:pt-12">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]">O dia do Seu José</h2>
            <div className="flex items-center gap-2 md:gap-4">
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Dia anterior" onClick={() => p.onSelectDay(shiftDate(p.selected, -1))} className="cursor-pointer rounded-full p-1.5 text-ink-muted transition-colors hover:bg-paper hover:text-ink">
                  <Arrow dir="left" />
                </button>
                <span className="min-w-[104px] text-center text-sm leading-5 font-medium text-ink">{dayLabel(p.selected, p.today)}</span>
                <button
                  type="button"
                  aria-label="Próximo dia"
                  disabled={isToday}
                  onClick={() => p.onSelectDay(shiftDate(p.selected, 1))}
                  className="cursor-pointer rounded-full p-1.5 text-ink-muted transition-colors hover:bg-paper hover:text-ink disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
                >
                  <Arrow dir="right" />
                </button>
              </div>
              {!isToday && (
                <button type="button" onClick={() => p.onSelectDay(p.today)} className="hidden cursor-pointer text-sm leading-5 font-medium text-primary-strong hover:underline md:block">
                  Voltar para hoje
                </button>
              )}
              <CalendarPopover selected={p.selected} today={p.today} marked={p.marked} onSelect={p.onSelectDay} />
            </div>
          </div>
          {errorCopy && <p className="text-sm text-ink-muted">{errorCopy}</p>}
          {p.timelineReady && !errorCopy && (
            <>
              {p.items.length === 0 && <p className="text-sm leading-[22px] text-ink-muted">{isToday ? "Nada registrado hoje ainda." : "Nada registrado neste dia."}</p>}
              <div className="hidden md:block">
                <HomeTimeline key={p.selected} items={p.items} nowIso={isToday ? new Date().toISOString() : null} />
              </div>
              <div className="md:hidden">
                <DayTimeline events={listEvents(p.items)} alertActive hideTitle />
              </div>
            </>
          )}
        </StaggerItem>

        <StaggerItem className="px-5 pt-12 md:px-16 md:pt-14">
          <WeekNumbers items={p.numbers} range="últimos 7 dias" />
        </StaggerItem>
      </Stagger>
      <AgentFab />
    </>
  );
}

/** Demo mode (no API): today's fixture events on today's date. */
function demoItems(today: string): TimelineItem[] {
  return dayEvents.map((e) => {
    const [h, m] = e.time.split("h").map(Number);
    const at = new Date(`${today}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00-03:00`).toISOString();
    const recado = e.text.startsWith("Recado: ");
    return { id: e.id, at, kind: recado ? "recado" : "alerta", time: e.time, text: recado ? e.text.slice(8) : e.text, open: e.alertOnly } as TimelineItem;
  }).filter((i) => i.kind === "recado" || i.open);
}
const DEMO_NUMBERS: WeekNumber[] = [
  { id: "sintomas", value: 3, label: "sintomas relatados", tone: "ink", cta: "Ver mais", to: "/agente", details: [{ id: "a", text: "tontura", count: 3 }] },
  { id: "quedas", value: 1, label: "alerta de queda", tone: "urgent", cta: "Ver mais", to: "/agente", details: [] },
  { id: "insights", value: 2, label: "insights do agente", tone: "ink", cta: "Ver mais", to: "/agente", details: [{ id: "a", text: "tontura", count: 3 }, { id: "b", text: "remédio acabando", count: 1 }] },
  { id: "conferir", value: 2, label: "ações esperando alguém confirmar", tone: "pending", cta: "Confirmar", to: "/agente/recados", details: [{ id: "a", text: '"Remédio da pressão acabando"' }, { id: "b", text: '"Consulta na quinta"' }] },
];

function DemoPainel() {
  const { active, startedAt, clearForced } = useAlertActive();
  const today = spDate(new Date());
  const [selected, select] = useSelectedDay(today);
  const onFalseAlarm = () => {
    clearForced();
    demoActions.falseAlarm();
  };
  const items = selected === today ? demoItems(today).filter((i) => i.kind === "recado" || active) : [];
  return (
    <PainelView
      greeting={greeting}
      active={active}
      alert={activeAlert}
      startedAt={startedAt}
      allClear={allClear}
      items={items}
      today={today}
      selected={selected}
      onSelectDay={select}
      marked={new Set([today])}
      numbers={DEMO_NUMBERS}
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
  const now = new Date();
  const today = spDate(now);
  const [selected, select] = useSelectedDay(today);
  const overview = useOverview();
  const timeline = useTimeline(selected === today ? undefined : selected);
  const voice = useVoiceDay();
  const dayMessages = useDayMessages(selected, today);
  const week = useWeekMessages();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const marked = useMemo(() => {
    const days = new Set<string>();
    for (const m of week.data?.items ?? []) days.add(spDate(new Date(m.at)));
    for (const [day, counts] of Object.entries(voice?.insights.counts.by_day ?? {})) if (Object.values(counts).some((n) => n > 0)) days.add(day);
    if (timeline.data?.items.length) days.add(timeline.data.date);
    return days;
  }, [week.data, voice?.insights, timeline.data]);

  if (overview.isError && !overview.data) {
    return <p className="px-5 py-10 text-base text-ink md:px-16">Não deu para carregar o painel. Tente de novo em instantes.</p>;
  }
  if (!overview.data) return <p className="px-5 py-10 text-base text-ink-muted md:px-16">Carregando o painel…</p>;

  const o = overview.data;
  const incident = o.active_incident;
  const names = Object.fromEntries(o.members.map((m) => [m.caregiver_id, m.name]));
  const active = forced === "alerta" ? true : forced === "tudo-bem" ? false : !!incident;
  // A voice side that is off answers `null`: the day still shows its alerts.
  const messagesReady = dayMessages.data !== undefined || dayMessages.isError;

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
      allClear={allClearFrom(voice?.messages, voice?.tasks, now, timeline.data && selected === today ? timeline.data.items.length : timeline.isError ? "error" : null)}
      items={timelineItemsFrom(timeline.data, dayMessages.data?.items)}
      today={today}
      selected={selected}
      onSelectDay={select}
      marked={marked}
      numbers={weekNumbersFrom(o, voice?.insights, week.data?.items)}
      timelineReady={!!timeline.data && messagesReady}
      timelineError={timeline.isError && !timeline.data}
      onFalseAlarm={() => void onFalseAlarm()}
      actionError={failure}
    />
  );
}

export default function Painel() {
  return API_URL ? <LivePainel /> : <DemoPainel />;
}
