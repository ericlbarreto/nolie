import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPostCoded, API_URL, CAREGIVER_ID, connectLive, PERSON_ID } from "../../lib/api";
import { type Category, type PriceInfo, type Recado, type Task, type WeekDay, type WeekGroup } from "./data";
import { conversationsKey, deleteConversation, isServerConversation, toConversation, type ApiConversation } from "./chat-live";
import { failureMessage } from "./notice";
import { registerPeople } from "./people";
import type { AgenteAction } from "./state";

/**
 * The Agente screen on real data: the messages ("recados") and the tasks come from the active-listening API
 * and refresh when `/ws/dashboard` says something changed. Without `VITE_API_URL` none of this runs and the
 * screen keeps its demo fixtures.
 */

/* ------------------------------------------------------------ server shapes */

interface ApiPrices { source: "web" | "demo_recorded"; found_at: string; offers: Array<{ store: string; price_brl: number; url: string }> }
export interface ApiMessage {
  id: string; at: string; quote: string; category: Category; status: "recorded" | "waiting" | "working" | "done" | "failed" | "rejected"; action: string; task_id: string | null; urgent: boolean;
  prices: ApiPrices | null; google_event: { link: string } | null; agenda: { label: string; ics: string } | null;
  importance: { level: number };
}
export interface ApiTask {
  id: string; category: Category; requested_at: string; title: string; quote: string | null;
  place: { name: string; distance: string; detail: string; maps_query: string } | null;
  /** Every pharmacy found near the home, nearest first; `lat`/`lon` when the source had them (older servers omit the list). */
  pharmacies?: Array<{ name: string; address: string; distance: string; opening_hours?: string; phone?: string; route_url?: string; lat?: number; lon?: number }>;
  home?: { lat: number; lon: number } | null;
  prices: ApiPrices | null;
  event_id: string | null;
  importance: { level: number };
  owner: { kind: "none" } | { kind: "person"; caregiver_id: string; name: string; since: string; via: string | null } | { kind: "group"; since: string | null };
  done: { by: string; name: string; at: string } | null;
}

export interface LiveData { recados: Recado[]; tasks: Task[]; weekDays: WeekDay[]; weekGroups: WeekGroup[] }

/* ------------------------------------------------------------------ mapping */

const hm = (iso: string) => { const d = new Date(iso); return `${d.getHours()}h${String(d.getMinutes()).padStart(2, "0")}`; };
const quoted = (q: string) => `"${q}"`;
const STATUS_TEXT: Record<ApiMessage["status"], string> = { recorded: "Registrado", waiting: "Aguardando conferência", working: "Em andamento", done: "Concluído", failed: "Falhou", rejected: "Corrigido" };

const brl = (n: number) => `R$ ${n.toFixed(2).replace(".", ",")}`;
const toPrices = (p: ApiPrices | null): PriceInfo | undefined =>
  p && p.offers.length ? { source: p.source, foundAt: hm(p.found_at), offers: p.offers.map((o) => ({ store: o.store, price: brl(o.price_brl), url: o.url })) } : undefined;

export function toRecado(m: ApiMessage): Recado {
  const proof = { googleLink: m.google_event?.link, agendaIcs: m.agenda ? `${API_URL ?? ""}${m.agenda.ics}` : undefined, prices: toPrices(m.prices) };
  return {
    id: m.id, time: hm(m.at), quote: quoted(m.quote), action: m.action, category: m.category, taskId: m.task_id ?? undefined, status: STATUS_TEXT[m.status], importance: m.importance.level,
    ...(proof.googleLink || proof.agendaIcs || proof.prices ? { proof } : {}),
  };
}

/** Teaches the people registry the names the server gave to the task owners and to who finished each task. */
export function registerTaskPeople(items: ApiTask[]): void {
  registerPeople(items.flatMap((t) => [
    ...(t.owner.kind === "person" ? [{ id: t.owner.caregiver_id, name: t.owner.name }] : []),
    ...(t.done ? [{ id: t.done.by, name: t.done.name }] : []),
  ]));
}

export function toTask(t: ApiTask): Task {
  const owner: Task["owner"] =
    t.owner.kind === "person" ? { kind: "person", person: t.owner.caregiver_id, since: `às ${hm(t.owner.since)}`, via: t.owner.via === "panel" ? "pelo painel" : undefined }
    : t.owner.kind === "group" ? { kind: "group" } : { kind: "none" };
  return {
    id: t.id, category: t.category, requestedAt: hm(t.requested_at), title: t.title, short: t.title.replace(/^Comprar /, ""),
    quote: t.quote ? quoted(t.quote) : "",
    place: t.place ? { name: t.place.name, distance: t.place.distance, detail: t.place.detail, mapsQuery: t.place.maps_query } : undefined,
    pharmacies: t.pharmacies?.map((p) => ({ name: p.name, address: p.address, distance: p.distance, hours: p.opening_hours, routeUrl: p.route_url, lat: p.lat, lon: p.lon })),
    home: t.home ?? undefined,
    prices: toPrices(t.prices),
    eventId: t.event_id ?? undefined,
    importance: t.importance.level,
    owner,
    done: t.done ? { by: t.done.by, when: hm(t.done.at), quoteWhen: "hoje" } : undefined,
  };
}

const WEEKDAY = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** The last seven days (today last), with the count and the messages of each day. */
export function toWeek(messages: ApiMessage[], now = new Date()): { weekDays: WeekDay[]; weekGroups: WeekGroup[] } {
  const keyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const days: Date[] = [];
  for (let i = 6; i >= 0; i--) days.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
  const byDay = new Map<string, ApiMessage[]>();
  for (const m of messages) {
    const k = keyOf(new Date(m.at));
    byDay.set(k, [...(byDay.get(k) ?? []), m]);
  }
  const weekDays = days.map((d, i) => ({ short: i === 6 ? "Hoje" : SHORT[d.getDay()]!, date: d.getDate(), count: byDay.get(keyOf(d))?.length ?? 0, ...(i === 6 ? { today: true } : {}) }));
  const weekGroups = [...days].reverse().filter((d) => byDay.has(keyOf(d))).map((d, i) => ({
    id: `d${d.getDate()}`,
    label: `${WEEKDAY[d.getDay()]}, ${d.getDate()}${i === 0 && keyOf(d) === keyOf(now) ? " · hoje" : ""}`,
    ...(keyOf(d) === keyOf(now) ? { today: true } : {}),
    items: byDay.get(keyOf(d))!.sort((a, b) => b.at.localeCompare(a.at)).map((m) => ({ time: hm(m.at), quote: quoted(m.quote), category: m.category, ...(m.task_id ? { taskId: m.task_id } : {}) })),
  }));
  return { weekDays, weekGroups };
}

/* -------------------------------------------------------------------- hooks */

const base = `/api/persons/${PERSON_ID}`;
export const liveEnabled = API_URL !== undefined;

/** Fetches the messages (today and the week) and the tasks, and keeps them fresh. `undefined` while loading or when the API is not set. */
export function useLiveData(): { data: LiveData | undefined; error: boolean } {
  const qc = useQueryClient();
  useEffect(() => connectLive(() => void qc.invalidateQueries({ queryKey: ["voice"] })), [qc]);
  const week = useQuery({ queryKey: ["voice", "messages", "week"], enabled: liveEnabled, refetchInterval: 20_000, queryFn: () => apiGet<{ items: ApiMessage[] }>(`${base}/messages?range=week`) });
  const day = useQuery({ queryKey: ["voice", "messages", "day"], enabled: liveEnabled, refetchInterval: 20_000, queryFn: () => apiGet<{ items: ApiMessage[] }>(`${base}/messages?range=day`) });
  const tasks = useQuery({ queryKey: tasksKey, enabled: liveEnabled, refetchInterval: 20_000, queryFn: () => apiGet<{ items: ApiTask[] }>(`${base}/tasks`) });
  const error = week.isError || day.isError || tasks.isError;
  // Memoised on the fetched payloads: a new object on every render would make the screen's effect run forever.
  const data = useMemo<LiveData | undefined>(
    () => (week.data && day.data && tasks.data ? (registerTaskPeople(tasks.data.items), { recados: day.data.items.map(toRecado), tasks: tasks.data.items.map(toTask), ...toWeek(week.data.items) }) : undefined),
    [week.data, day.data, tasks.data],
  );
  return { data, error };
}

/** The action that puts the screen back on the last state the server gave, or `null` while nothing has arrived. */
export function restoreAction(data: LiveData | undefined): AgenteAction | null {
  return data ? { type: "loadLive", ...data } : null;
}

/* ------------------------------------------------- insights and caregivers */

/** `GET /insights`: a factual count of what he said in the last 7 days (no cause, no advice). */
export interface ApiInsights {
  from: string;
  to: string;
  text: string;
  /** `by_day` is keyed by date (YYYY-MM-DD), then by report type (`symptom`, `pain`, `medication_out`...). */
  counts: { by_type: Record<string, number>; symptoms: Record<string, number>; pain_by_body_part: Record<string, number>; by_day: Record<string, Record<string, number>> };
  highlights: Array<{ kind: "symptom" | "pain" | "medication_out" | "medication_missed" | "appointment"; label: string; count: number }>;
  total: number;
  /** The next appointment on record, with the labels of the insights already noted for it. `place` is always null for now. */
  next_appointment: null | { id: string; starts_at: string; label: string; place: string | null; noted: string[] };
}

/** What the insight card offers for the next appointment: nothing, the button, or the "already noted" line. */
export function appointmentOffer(next: ApiInsights["next_appointment"] | undefined, mainLabel: string | undefined): { kind: "none" } | { kind: "add"; label: string; appointmentId: string } | { kind: "noted"; label: string } {
  if (!next || !mainLabel) return { kind: "none" };
  return next.noted.includes(mainLabel) ? { kind: "noted", label: next.label } : { kind: "add", label: next.label, appointmentId: next.id };
}

/** `GET /members`: each caregiver with the tasks they took. */
interface ApiMembers {
  items: Array<{ caregiver_id: string; name: string; is_checker: boolean; open_tasks: Array<{ id: string; title: string }> }>;
  unassigned: number;
  asked_in_group: number;
}

/** `GET /overview` (incident side of the API): only the caregivers' relation ("filha") is used here. */
interface ApiOverview { members: Array<{ caregiver_id: string; label: string }> }

export interface LiveMember { caregiverId: string; name: string; role: string; openTasks: string[]; isViewer: boolean }

export function useLiveInsights() {
  return useQuery({ queryKey: ["voice", "insights"], enabled: liveEnabled, refetchInterval: 60_000, queryFn: () => apiGet<ApiInsights>(`${base}/insights`) });
}

/** The caregivers from the server, with their relation and what each one took. `undefined` until both reads arrive. */
export function useLiveMembers(): { members: LiveMember[] | undefined; unassigned: number; inGroup: number; error: boolean } {
  const members = useQuery({ queryKey: ["voice", "members"], enabled: liveEnabled, refetchInterval: 20_000, queryFn: () => apiGet<ApiMembers>(`${base}/members`) });
  // Under "voice" too, so a live update or a saved profile refreshes the relation ("filha") with the rest.
  const overview = useQuery({ queryKey: ["voice", "overview"], enabled: liveEnabled, queryFn: () => apiGet<ApiOverview>(`${base}/overview`) });
  const list = useMemo<LiveMember[] | undefined>(() => {
    if (!members.data) return undefined;
    // The relation is a nice-to-have: without the overview the row shows only the name.
    const labels = new Map((overview.data?.members ?? []).map((m) => [m.caregiver_id, m.label]));
    registerPeople(members.data.items.map((m) => ({ id: m.caregiver_id, name: m.name, role: labels.get(m.caregiver_id) })));
    return members.data.items.map((m) => ({
      caregiverId: m.caregiver_id,
      name: m.name,
      role: labels.get(m.caregiver_id) ?? "",
      openTasks: m.open_tasks.map((t) => t.title.replace(/^Comprar /, "")),
      isViewer: m.caregiver_id === CAREGIVER_ID,
    }));
  }, [members.data, overview.data]);
  return { members: list, unassigned: members.data?.unassigned ?? 0, inGroup: members.data?.asked_in_group ?? 0, error: members.isError };
}

export const tasksKey = ["voice", "tasks"] as const;

/**
 * The server's task list with one task action already applied, so the cached list agrees with the screen until the
 * refetch lands. Without it, a messages refetch that finishes first rebuilds the screen from the old task list and the
 * owner flips back to "Sem responsável" for a few seconds. Other actions leave the list as it is.
 */
export function applyTaskAction(items: ApiTask[], action: AgenteAction, now: Date): ApiTask[] {
  const at = now.toISOString();
  const patch = (id: string, fn: (t: ApiTask) => ApiTask) => items.map((t) => (t.id === id ? fn(t) : t));
  switch (action.type) {
    case "take":
      return patch(action.taskId, (t) => (t.done ? t : { ...t, owner: { kind: "person", caregiver_id: CAREGIVER_ID, name: "", since: at, via: "panel" } }));
    case "assign":
      return patch(action.taskId, (t) => ({ ...t, owner: { kind: "person", caregiver_id: action.person, name: "", since: at, via: "assigned" } }));
    case "askGroup":
      return patch(action.taskId, (t) => ({ ...t, owner: { kind: "group", since: at } }));
    case "done":
      return patch(action.taskId, (t) => ({ ...t, done: { by: t.owner.kind === "person" ? t.owner.caregiver_id : CAREGIVER_ID, name: "", at } }));
    default:
      return items;
  }
}

/**
 * Wraps the screen's dispatch: the four task actions ("Eu cuido", "Pedir para alguém", "Perguntar no grupo",
 * "Marcar como feito") and deleting a saved chat also go to the server. The screen updates at once; if the server refuses, the person is told and the refresh brings back what the server has.
 */
export function useLiveDispatch(dispatch: (a: AgenteAction) => void, onError: (message: string) => void): (a: AgenteAction) => void {
  const qc = useQueryClient();
  const ref = useRef(dispatch);
  ref.current = dispatch;
  const errRef = useRef(onError);
  errRef.current = onError;
  return useCallback((action: AgenteAction) => {
    ref.current(action);
    if (!liveEnabled) return;
    if (action.type === "take" || action.type === "assign" || action.type === "askGroup" || action.type === "done") {
      // A task list fetched before this action must not overwrite it: drop the in-flight one, patch the cached one.
      void qc.cancelQueries({ queryKey: tasksKey });
      qc.setQueryData<{ items: ApiTask[] }>(tasksKey, (old) => (old ? { items: applyTaskAction(old.items, action, new Date()) } : old));
    }
    const send = (path: string, body: object = {}) => apiPostCoded(`${base}/tasks/${path}`, body).catch((e: unknown) => errRef.current(failureMessage(e))).finally(() => void qc.invalidateQueries({ queryKey: ["voice"] }));
    if (action.type === "take") void send(`${action.taskId}/claim`, { caregiver_id: CAREGIVER_ID });
    else if (action.type === "assign") void send(`${action.taskId}/assign`, { caregiver_id: action.person });
    else if (action.type === "askGroup") void send(`${action.taskId}/ask-group`);
    else if (action.type === "done") void send(`${action.taskId}/done`, { caregiver_id: CAREGIVER_ID });
    else if (action.type === "deleteChat" && isServerConversation(action.id))
      void deleteConversation(action.id).catch((e: unknown) => {
        errRef.current(failureMessage(e));
        // Put the chat back: the cached list still has it, and an unchanged refetch would not re-sync the screen.
        const cached = qc.getQueryData<ApiConversation[]>(conversationsKey);
        if (cached) ref.current({ type: "syncChats", list: cached.map((c) => toConversation(c, new Date())) });
      }).finally(() => void qc.invalidateQueries({ queryKey: conversationsKey }));
  }, [qc]);
}
