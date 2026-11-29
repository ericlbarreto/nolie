import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Stagger, StaggerItem, easeOutSoft } from "../components/motion";
import { ApiCodeError, ApiError, apiPost, apiPostCoded, CAREGIVER_ID, PERSON_ID } from "../lib/api";
import { demoActions } from "../lib/demo-store";
import { recadoPath, taskPath } from "../features/agente/home-cards";
import { failureMessage } from "../features/agente/notice";
import { useAgenteUi } from "../features/agente/provider";
import { HomeTimeline } from "../features/painel/home-timeline";
import { shiftDate, spDate, type TimelineItem } from "../features/painel/home-layout";
import { usePainelLive } from "../features/painel/live";
import { actionError } from "../features/painel/map";
import { ConversarButton } from "../features/diario/conversar";
import { diaryLive, useDiary } from "../features/diario/live";
import { countByFilter, dayEntries, daySummary, dayTitle, weekRangeLabel, weekStrip, type DiaryEntry, type DiaryFilter } from "../features/diario/model";
import { AutoHeight, DayList, FilterChips, ViewToggle, WeekStrip, type DayView } from "../features/diario/ui";

/** `now`, refreshed every 30 s: "agora" on the timeline and "há N min" on a running fall. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const FILTER_PARAM: Record<DiaryFilter, string | null> = { Todos: null, Saúde: "saude", Remédio: "remedio", Consulta: "consulta", Queda: "quedas" };
const PARAM_FILTER: Record<string, DiaryFilter> = { saude: "Saúde", remedio: "Remédio", consulta: "Consulta", quedas: "Queda" };

/** The day (`?dia=`), the week shown (`?semana=`, its last day), the filter (`?filtro=`) and the view (`?ver=`) live in the URL. */
function usePainelParams(today: string) {
  const [params, setParams] = useSearchParams();
  const dia = params.get("dia");
  const semana = params.get("semana");
  const selected = isDate(dia) && dia <= today ? dia : today;
  // A day from an old link opens the week it belongs to.
  const end = isDate(semana) && semana <= today && semana >= selected && shiftDate(semana, -6) <= selected ? semana : selected >= shiftDate(today, -6) ? today : selected;
  const filter: DiaryFilter = PARAM_FILTER[params.get("filtro") ?? ""] ?? "Todos";
  const view: DayView = params.get("ver") === "linha" ? "linha" : "lista";
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  return {
    selected,
    end,
    filter,
    view,
    selectDay: (d: string) => set({ dia: d === today ? null : d, semana: end === today ? null : end }),
    moveWeek: (days: number) => {
      const target = shiftDate(end, days);
      const nextEnd = target > today ? today : target;
      set({ semana: nextEnd === today ? null : nextEnd, dia: nextEnd === today ? null : nextEnd });
    },
    setFilter: (f: DiaryFilter) => set({ filtro: FILTER_PARAM[f] }),
    setView: (v: DayView) => set({ ver: v === "linha" ? "linha" : null }),
  };
}

function ago(iso: string, now: Date): string {
  const min = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  return min < 1 ? "agora há pouco" : min < 60 ? `há ${min} ${min === 1 ? "minuto" : "minutos"}` : `há ${Math.round(min / 60)} h`;
}

/** The day as badges on the hour axis: recados above (in their colour), falls below. */
function timelineItems(day: DiaryEntry[]): TimelineItem[] {
  return day.map((e): TimelineItem =>
    e.kind === "recado"
      ? { id: e.id, at: e.at, kind: "recado", time: e.time, text: e.quote.length > 34 ? `${e.quote.slice(0, 33).trimEnd()}…` : e.quote, category: e.category, href: e.taskId ? taskPath(e.taskId) : recadoPath(e.id) }
      : { id: e.id, at: e.at, kind: "alerta", time: e.time, text: e.open ? `${e.title} · ${Date.now() - Date.parse(e.at) > 6 * 3_600_000 ? "em aberto" : "agora"}` : e.title, open: e.open, href: `/alerta/${e.id}` },
  );
}

function LiveSync() {
  usePainelLive();
  return null;
}

export default function Painel() {
  const now = useNow();
  const today = spDate(now);
  const p = usePainelParams(today);
  const reduce = useReducedMotion();
  const qc = useQueryClient();
  const { notify } = useAgenteUi();
  const [busy, setBusy] = useState(false);
  const diary = useDiary(p.end, now);

  const inWeek = useMemo(() => {
    const from = shiftDate(p.end, -6);
    return diary.entries.filter((e) => e.date >= from && e.date <= p.end);
  }, [diary.entries, p.end]);
  const counts = countByFilter(inWeek);
  const days = weekStrip(inWeek, p.end, today, p.filter);
  const day = dayEntries(inWeek, p.selected, p.filter);
  const recadosWeek = inWeek.filter((e) => e.kind === "recado").length;
  const quedasWeek = inWeek.length - recadosWeek;

  async function act(run: () => Promise<unknown>, keys: string[][]) {
    if (busy) return;
    setBusy(true);
    try {
      await run();
    } catch (e) {
      notify(e instanceof ApiCodeError ? failureMessage(e) : actionError(e instanceof ApiError ? e.status : 0));
    } finally {
      setBusy(false);
      for (const queryKey of keys) await qc.invalidateQueries({ queryKey });
    }
  }
  const actions = diaryLive
    ? {
        onClaim: (taskId: string) => void act(() => apiPostCoded(`/api/persons/${PERSON_ID}/tasks/${taskId}/claim`, { caregiver_id: CAREGIVER_ID }), [["voice"]]),
        onAck: (id: string) => void act(() => apiPost(`/api/incidents/${id}/ack`, { caregiver_id: CAREGIVER_ID }), [["painel"]]),
        onFalseAlarm: (id: string) => void act(() => apiPost(`/api/incidents/${id}/false-alarm`, { caregiver_id: CAREGIVER_ID }), [["painel"]]),
      }
    : { onFalseAlarm: () => demoActions.falseAlarm() };

  const isToday = p.selected === today;
  const empty = p.filter === "Queda" ? "Nenhuma queda neste dia." : isToday ? "Nada registrado hoje ainda." : "Nada registrado neste dia.";

  return (
    <Stagger gap={0.07} className="flex flex-col gap-8 px-5 pt-6 pb-14 md:gap-9 md:px-16 md:pt-8">
      {diaryLive && <LiveSync />}
      <StaggerItem className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between md:gap-10">
        <div className="flex max-w-[820px] flex-col gap-1.5">
          <h1 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-ink md:text-2xl md:leading-[38px] md:tracking-[-0.025em]">Diário do Seu José</h1>
          <p className="text-base leading-[26px] text-ink-muted">Cada recado e cada queda no dia em que aconteceu, com quem ficou responsável.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/painel/quem-cuida" className="rounded-md border border-rule px-[18px] py-[11px] text-sm leading-5 font-semibold text-ink transition-colors hover:border-ink-muted">
            Quem cuida do quê
          </Link>
          <ConversarButton />
        </div>
      </StaggerItem>

      <StaggerItem>
        <FilterChips value={p.filter} counts={counts} onChange={p.setFilter} />
      </StaggerItem>

      <StaggerItem>
        {diary.error && <p className="pb-3 text-sm text-pending">Parte dos dados não carregou. Mostrando o que chegou.</p>}
        <WeekStrip
          days={days}
          selected={p.selected}
          range={weekRangeLabel(p.end)}
          caption={`${recadosWeek} ${recadosWeek === 1 ? "recado" : "recados"} e ${quedasWeek} ${quedasWeek === 1 ? "queda" : "quedas"} na semana · a barra mostra as categorias do dia`}
          canNext={p.end < today}
          onPrev={() => p.moveWeek(-7)}
          onNext={() => p.moveWeek(7)}
          onSelect={p.selectDay}
        />
      </StaggerItem>

      <StaggerItem className="flex flex-col gap-5 border-t border-rule pt-7">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]">{dayTitle(p.selected, today)}</h2>
          <span className="flex-1 text-sm leading-5 text-ink-muted">{diary.ready ? daySummary(day) : ""}</span>
          <ViewToggle value={p.view} onChange={p.setView} />
        </div>
        {!diary.ready ? (
          <p className="text-sm text-ink-muted">Carregando o dia…</p>
        ) : (
          <AutoHeight>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${p.selected}-${p.view}-${p.filter}`}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: reduce ? 0 : 0.12 } }}
              transition={{ duration: reduce ? 0 : 0.25, ease: easeOutSoft }}
            >
              {p.view === "linha" ? (
                <>
                  {day.length === 0 && <p className="pb-4 text-sm leading-[22px] text-ink-muted">{empty}</p>}
                  <div className="overflow-x-auto">
                    <div className="min-w-[760px]">
                      <HomeTimeline items={timelineItems(day)} nowIso={isToday ? now.toISOString() : null} />
                    </div>
                  </div>
                </>
              ) : (
                <DayList entries={day} empty={empty} ago={(iso) => ago(iso, now)} busy={busy} {...actions} />
              )}
            </motion.div>
          </AnimatePresence>
          </AutoHeight>
        )}
      </StaggerItem>
    </Stagger>
  );
}
