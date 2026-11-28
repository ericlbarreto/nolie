import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { IncidentView } from "@nolie/shared";
import { API_URL, ApiError, apiGet, PERSON_ID } from "../../lib/api";
import { useDemo } from "../../lib/demo-store";
import type { ApiMessage, ApiTask } from "../agente/live";
import { caregiverNames, getIncident } from "../alerta/data";
import { shiftDate, spDate } from "../painel/home-layout";
import { useOverview } from "../painel/live";
import { toEntries, type DiaryEntry } from "./model";

/**
 * The diary's data: seven days of recados (one `?date=` read per day, so any week can be shown), every task (for
 * who has each one) and the person's incidents. Without `VITE_API_URL` the screen shows the demo week below.
 */

const base = `/api/persons/${PERSON_ID}`;
export const diaryLive = API_URL !== undefined;

/** A voice route that answers 404 (the API runs without MongoDB) is "nothing recorded", not an error. */
async function orEmpty<T>(path: string, empty: T): Promise<T> {
  try {
    return await apiGet<T>(path);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return empty;
    throw e;
  }
}

export interface Diary {
  entries: DiaryEntry[];
  names: Record<string, string>;
  /** False until every read answered once (so "Sem recado" never flashes). */
  ready: boolean;
  error: boolean;
}

function useLiveDiary(end: string, now: Date): Diary {
  const dates = useMemo(() => Array.from({ length: 7 }, (_, i) => shiftDate(end, -i)), [end]);
  const days = useQueries({
    queries: dates.map((date) => ({
      queryKey: ["voice", "diario", "messages", date],
      refetchInterval: 30_000,
      queryFn: () => orEmpty<{ items: ApiMessage[] }>(`${base}/messages?date=${date}`, { items: [] }),
    })),
  });
  const tasks = useQuery({ queryKey: ["voice", "diario", "tasks"], refetchInterval: 30_000, queryFn: () => orEmpty<{ items: ApiTask[] }>(`${base}/tasks?status=all`, { items: [] }) });
  const incidents = useQuery({ queryKey: ["painel", "incidents"], refetchInterval: 30_000, queryFn: () => apiGet<{ incidents: IncidentView[] }>(`${base}/incidents?limit=100`) });
  const overview = useOverview();

  const messages = days.map((d) => d.data?.items ?? []);
  const ready = days.every((d) => d.data !== undefined || d.isError) && (tasks.data !== undefined || tasks.isError) && (incidents.data !== undefined || incidents.isError);
  const error = days.some((d) => d.isError && !d.data) || (incidents.isError && !incidents.data);
  const names = useMemo(() => Object.fromEntries((overview.data?.members ?? []).map((m) => [m.caregiver_id, m.name])), [overview.data]);
  const key = days.map((d) => d.dataUpdatedAt).join(",");
  const entries = useMemo(
    () => toEntries(messages.flat(), tasks.data?.items ?? [], incidents.data?.incidents ?? [], names, now),
    // `messages` is rebuilt on every render; the update stamps say when it really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, tasks.data, incidents.data, names],
  );
  return { entries, names, ready, error };
}

/* ----------------------------------------------------------------- demo week */

const iso = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-03:00`).toISOString();

function demoMessage(id: string, date: string, hhmm: string, category: ApiMessage["category"], quote: string, action: string, extra: Partial<ApiMessage> = {}): ApiMessage {
  return { id, at: iso(date, hhmm), quote, category, status: "recorded", action, task_id: null, urgent: false, prices: null, google_event: null, agenda: null, importance: { level: 0 }, ...extra };
}

/** Synthetic week (fictional people), dated from today so the demo always shows a full week. */
export function demoDiary(today: string, incident: "active" | "resolved" | "none", startedAt: string, resolution?: IncidentView["resolution"]): { messages: ApiMessage[]; tasks: ApiTask[]; incidents: IncidentView[] } {
  const d = (n: number) => shiftDate(today, -n);
  const messages = [
    demoMessage("m-0859", d(0), "08:59", "Remédio", "Meu remédio pra pressão acabou.", "Achou 3 farmácias perto, a mais barata a R$ 2,19.", { task_id: "remedio", status: "done" }),
    demoMessage("m-0900", d(0), "09:00", "Saúde", "Acordei meio tonto hoje também.", "Anotado."),
    demoMessage("m-1040", d(0), "10:40", "Consulta", "Tenho consulta com o cardiologista quinta.", "Marcou na agenda: quinta, 15h.", { status: "done", google_event: { link: "https://calendar.google.com/" } }),
    demoMessage("m-1105", d(0), "11:05", "Saúde", "Um mal-estar no peito, sinto que dói muito.", "Emergência registrada.", { urgent: true }),
    demoMessage("m-1012", d(1), "10:12", "Consulta", "Tenho que marcar o exame de sangue.", "Criou a tarefa de marcar o exame.", { task_id: "exame", status: "done" }),
    demoMessage("m-1321", d(1), "13:21", "Consulta", "Preciso marcar o retorno no cardiologista.", "Criou a tarefa de marcar o retorno.", { task_id: "retorno", status: "done" }),
    demoMessage("m-0912", d(3), "09:12", "Saúde", "Levantei e a cabeça rodou um pouco.", "Anotado."),
    demoMessage("m-0930", d(3), "09:30", "Remédio", "O remédio da pressão tá acabando.", "Anotado."),
    demoMessage("m-1510", d(3), "15:10", "Remédio", "Acho que só tem mais dois comprimidos.", "Anotado."),
    demoMessage("m-1940", d(3), "19:40", "Remédio", "Não esquece do meu remédio.", "Anotado."),
    demoMessage("m-0740", d(4), "07:40", "Saúde", "Tô meio tonto.", "Anotado."),
  ];
  const owner = (id: string, name: string, at: string) => ({ kind: "person" as const, caregiver_id: id, name, since: at, via: "panel" });
  const task = (id: string, category: ApiTask["category"], title: string, event: string, o: ApiTask["owner"]): ApiTask => ({
    id, category, requested_at: messages.find((m) => m.id === event)!.at, title, quote: messages.find((m) => m.id === event)!.quote, place: null, prices: null, event_id: event, importance: { level: o.kind === "none" ? 3 : 1 }, owner: o, done: null,
  });
  const tasks = [
    task("remedio", "Remédio", "Comprar o remédio da pressão", "m-0859", owner("cg_maria", "Maria", iso(d(0), "09:10"))),
    task("exame", "Consulta", "Marcar o exame de sangue", "m-1012", { kind: "none" }),
    task("retorno", "Consulta", "Marcar o retorno no cardiologista", "m-1321", owner("cg_pedro", "Pedro", iso(d(0), "13:40"))),
    { ...task("dipirona", "Remédio", "Comprar dipirona", "m-0930", owner("cg_pedro", "Pedro", iso(d(2), "10:00"))), done: { by: "cg_pedro", name: "Pedro", at: iso(d(2), "11:20") }, importance: { level: 0 } },
    { ...task("omeprazol", "Remédio", "Comprar omeprazol", "m-1510", owner("cg_ana", "Ana", iso(d(3), "15:30"))), done: { by: "cg_ana", name: "Ana", at: iso(d(3), "16:20") }, importance: { level: 0 } },
  ];
  const past: IncidentView = { ...getIncident("resolved", "help_arrived"), id: "inc_demo_passada", opened_at: iso(d(2), "14:32"), updated_at: iso(d(2), "14:50"), resolved_by: "cg_pedro", note: "Escorregou no tapete, já está sentado e bem." };
  // The demo incident of today (the virtual wristband drives it), moved to today's date.
  const now_: IncidentView[] = incident === "none" ? [] : [{ ...getIncident(incident, resolution ?? "ok_confirmed"), opened_at: startedAt, updated_at: startedAt }];
  return { messages, tasks, incidents: [...now_, past] };
}

function useDemoDiary(now: Date): Diary {
  const demo = useDemo();
  const today = spDate(now);
  const data = useMemo(() => demoDiary(today, demo.incident, demo.startedAt, demo.resolution), [today, demo.incident, demo.startedAt, demo.resolution]);
  const entries = useMemo(() => toEntries(data.messages, data.tasks, data.incidents, caregiverNames, now), [data, now]);
  return { entries, names: caregiverNames, ready: true, error: false };
}

/** The week ending on `end` (YYYY-MM-DD). `now` drives "agora" and how long ago things happened. */
export function useDiary(end: string, now: Date): Diary {
  // Only one of the two runs for the whole life of the app (the API is set at build time).
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return diaryLive ? useLiveDiary(end, now) : useDemoDiary(now);
}

/** Every task (open and done) with who has it: "Quem cuida do quê". Shares the diary's cache. */
export function useTasks(now: Date): { tasks: ApiTask[] | undefined; error: boolean } {
  const demo = useDemo();
  const q = useQuery({ queryKey: ["voice", "diario", "tasks"], enabled: diaryLive, refetchInterval: 30_000, queryFn: () => orEmpty<{ items: ApiTask[] }>(`${base}/tasks?status=all`, { items: [] }) });
  const today = spDate(now);
  const demoTasks = useMemo(() => demoDiary(today, demo.incident, demo.startedAt, demo.resolution).tasks, [today, demo.incident, demo.startedAt, demo.resolution]);
  return diaryLive ? { tasks: q.data?.items, error: q.isError } : { tasks: demoTasks, error: false };
}
