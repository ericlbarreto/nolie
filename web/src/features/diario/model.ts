import type { IncidentView } from "@nolie/shared";
import type { ApiMessage, ApiTask } from "../agente/live";
import { alertFrom } from "../painel/map";
import { shiftDate, spDate } from "../painel/home-layout";
import type { EscalationStep } from "../painel/data";

/**
 * The Painel's diary: every recado and every fall, by day, in the four categories the server produces today
 * (Saúde, Remédio, Consulta from the active listening; Queda from the wristband). Pure functions, so the screen
 * and the tests share them.
 */

export type DiaryCategory = "Saúde" | "Remédio" | "Consulta" | "Queda";
export const DIARY_CATEGORIES: DiaryCategory[] = ["Saúde", "Remédio", "Consulta", "Queda"];
export type DiaryFilter = DiaryCategory | "Todos";

/** Who has the task a recado became (server data). */
export type EntryOwner =
  | { kind: "none" }
  | { kind: "group" }
  | { kind: "person"; id: string; name: string; since: string }
  | { kind: "done"; name: string; at: string };

export interface RecadoEntry {
  kind: "recado";
  id: string;
  at: string;
  date: string;
  time: string;
  category: Exclude<DiaryCategory, "Queda">;
  quote: string;
  /** What the agent did, in the server's words. */
  action: string;
  urgent: boolean;
  status: ApiMessage["status"];
  taskId?: string;
  owner?: EntryOwner;
  googleLink?: string;
}

export interface QuedaEntry {
  kind: "queda";
  id: string;
  at: string;
  date: string;
  time: string;
  category: "Queda";
  title: string;
  /** Still running: the card and the day turn full red. */
  open: boolean;
  /** Someone said "Estou indo" (the calls stop). */
  acked: boolean;
  resolution?: IncidentView["resolution"];
  resolvedBy?: string;
  note?: string;
  description: string;
  steps: EscalationStep[];
}

export type DiaryEntry = RecadoEntry | QuedaEntry;

/** "9h05" in São Paulo time. */
export function spTime(iso: string): string {
  const sp = new Date(Date.parse(iso) - 3 * 3_600_000);
  return `${sp.getUTCHours()}h${String(sp.getUTCMinutes()).padStart(2, "0")}`;
}

const SERVER_CATEGORIES = new Set(["Saúde", "Remédio", "Consulta"]);
const FINAL: ReadonlyArray<IncidentView["status"]> = ["resolved", "cancelled", "dismissed"];

function ownerOf(task: ApiTask | undefined): EntryOwner | undefined {
  if (!task) return undefined;
  if (task.done) return { kind: "done", name: task.done.name, at: spTime(task.done.at) };
  if (task.owner.kind === "person") return { kind: "person", id: task.owner.caregiver_id, name: task.owner.name, since: spTime(task.owner.since) };
  if (task.owner.kind === "group") return { kind: "group" };
  return { kind: "none" };
}

/** Messages (any category the server sends; only the three it produces are kept), tasks and incidents as one list. */
export function toEntries(messages: ApiMessage[], tasks: ApiTask[], incidents: IncidentView[], names: Record<string, string>, now: Date): DiaryEntry[] {
  const byTask = new Map(tasks.map((t) => [t.id, t]));
  const recados: DiaryEntry[] = messages
    .filter((m) => SERVER_CATEGORIES.has(m.category))
    .map((m) => ({
      kind: "recado" as const,
      id: m.id,
      at: m.at,
      date: spDate(new Date(m.at)),
      time: spTime(m.at),
      category: m.category as RecadoEntry["category"],
      quote: m.quote,
      action: m.action,
      urgent: m.urgent,
      status: m.status,
      ...(m.task_id ? { taskId: m.task_id, owner: ownerOf(byTask.get(m.task_id)) } : {}),
      ...(m.google_event?.link ? { googleLink: m.google_event.link } : {}),
    }));
  const quedas: DiaryEntry[] = incidents.map((inc) => {
    const alert = alertFrom(inc, names, now);
    return {
      kind: "queda" as const,
      id: inc.id,
      at: inc.opened_at,
      date: spDate(new Date(inc.opened_at)),
      time: spTime(inc.opened_at),
      category: "Queda" as const,
      title: alert.title,
      open: !FINAL.includes(inc.status),
      acked: inc.status === "acknowledged",
      ...(inc.resolution ? { resolution: inc.resolution } : {}),
      ...(inc.resolved_by ? { resolvedBy: names[inc.resolved_by] ?? undefined } : {}),
      ...(inc.note ? { note: inc.note } : {}),
      description: alert.description,
      steps: alert.steps,
    };
  });
  return [...recados, ...quedas].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export const matches = (e: DiaryEntry, filter: DiaryFilter) => filter === "Todos" || e.category === filter;

/** The count on each filter chip, over the entries shown (the week on screen). */
export function countByFilter(entries: DiaryEntry[]): Record<DiaryFilter, number> {
  const out: Record<DiaryFilter, number> = { Todos: entries.length, Saúde: 0, Remédio: 0, Consulta: 0, Queda: 0 };
  for (const e of entries) out[e.category]++;
  return out;
}

const SHORT_WEEKDAYS = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];

export interface StripDay {
  date: string;
  /** "SEX 27". */
  label: string;
  today: boolean;
  /** Recados of the day under the filter (with "Quedas" selected: the falls). */
  count: number;
  unit: string;
  /** The coloured bar: one segment per category, in order, with its count. */
  segments: Array<{ category: DiaryCategory; count: number }>;
  hasQueda: boolean;
  /** A fall still running that day: the cell goes full red. */
  openQueda: boolean;
  /** One line under the bar: a fall, an urgent recado, a repeated category, or the last recado. */
  highlight: string;
}

const clip = (s: string, n = 22) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function highlightOf(day: DiaryEntry[], filter: DiaryFilter): string {
  const queda = day.find((e): e is QuedaEntry => e.kind === "queda");
  if (queda && (filter === "Todos" || filter === "Queda")) return `Queda às ${queda.time}`;
  const recados = day.filter((e): e is RecadoEntry => e.kind === "recado" && matches(e, filter));
  if (filter === "Queda") return "Sem queda";
  if (recados.length === 0) return "Sem recado";
  const urgent = recados.find((r) => r.urgent);
  if (urgent) return clip(urgent.quote);
  const counts = new Map<string, number>();
  for (const r of recados) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
  const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  if (n >= 3) return `${top} ${n}×`;
  return clip(recados[0]!.quote);
}

/** Seven days ending on `end` (YYYY-MM-DD), oldest first. */
export function weekStrip(entries: DiaryEntry[], end: string, today: string, filter: DiaryFilter): StripDay[] {
  const days: StripDay[] = [];
  for (let i = 6; i >= 0; i--) {
    const date = shiftDate(end, -i);
    const day = entries.filter((e) => e.date === date);
    const shown = day.filter((e) => (filter === "Queda" ? e.kind === "queda" : e.kind === "recado" && matches(e, filter)));
    const d = new Date(`${date}T12:00:00Z`);
    const segments = (["Saúde", "Remédio", "Consulta", "Queda"] as DiaryCategory[])
      .map((category) => ({ category, count: day.filter((e) => e.category === category && matches(e, filter)).length }))
      .filter((s) => s.count > 0);
    const count = shown.length;
    days.push({
      date,
      label: `${SHORT_WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}`,
      today: date === today,
      count,
      unit: filter === "Queda" ? (count === 1 ? "queda" : "quedas") : count === 1 ? "recado" : "recados",
      segments,
      hasQueda: day.some((e) => e.kind === "queda"),
      openQueda: day.some((e) => e.kind === "queda" && e.open),
      highlight: highlightOf(day, filter),
    });
  }
  return days;
}

/** The day's entries under the filter: a fall still running first, then newest first. */
export function dayEntries(entries: DiaryEntry[], date: string, filter: DiaryFilter): DiaryEntry[] {
  return entries
    .filter((e) => e.date === date && matches(e, filter))
    .sort((a, b) => Number(b.kind === "queda" && b.open) - Number(a.kind === "queda" && a.open) || Date.parse(b.at) - Date.parse(a.at));
}

/** "4 recados · 1 urgente", "1 queda acontecendo · 4 recados". */
export function daySummary(day: DiaryEntry[]): string {
  const recados = day.filter((e): e is RecadoEntry => e.kind === "recado");
  const quedas = day.filter((e): e is QuedaEntry => e.kind === "queda");
  const parts: string[] = [];
  const open = quedas.filter((q) => q.open).length;
  if (open) parts.push(`${open} ${open === 1 ? "queda acontecendo" : "quedas acontecendo"}`);
  else if (quedas.length) parts.push(`${quedas.length} ${quedas.length === 1 ? "queda" : "quedas"}`);
  if (recados.length) parts.push(`${recados.length} ${recados.length === 1 ? "recado" : "recados"}`);
  const urgent = recados.filter((r) => r.urgent).length;
  if (urgent) parts.push(`${urgent} ${urgent === 1 ? "urgente" : "urgentes"}`);
  const nobody = recados.filter((r) => r.owner?.kind === "none").length;
  if (nobody) parts.push(`${nobody} sem responsável`);
  return parts.join(" · ");
}

const WEEKDAYS_LONG = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "Hoje, sexta 27 de novembro" / "Quarta, 25 de novembro". */
export function dayTitle(date: string, today: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const tail = `${d.getUTCDate()} de ${MONTHS[d.getUTCMonth()]}`;
  const wd = WEEKDAYS_LONG[d.getUTCDay()]!;
  if (date === today) return `Hoje, ${wd} ${tail}`;
  if (date === shiftDate(today, -1)) return `Ontem, ${wd} ${tail}`;
  return `${wd[0]!.toUpperCase()}${wd.slice(1)}, ${tail}`;
}

/** "21 a 27 de novembro" (or "28 de novembro a 4 de dezembro"). */
export function weekRangeLabel(end: string): string {
  const a = new Date(`${shiftDate(end, -6)}T12:00:00Z`);
  const b = new Date(`${end}T12:00:00Z`);
  return a.getUTCMonth() === b.getUTCMonth()
    ? `${a.getUTCDate()} a ${b.getUTCDate()} de ${MONTHS[b.getUTCMonth()]}`
    : `${a.getUTCDate()} de ${MONTHS[a.getUTCMonth()]} a ${b.getUTCDate()} de ${MONTHS[b.getUTCMonth()]}`;
}

/** The resolution of a fall, as the family reads it. */
export const RESOLUTION_TEXT: Record<NonNullable<IncidentView["resolution"]>, string> = {
  false_alarm: "Falso alarme",
  ok_confirmed: "Ele está bem",
  help_arrived: "A ajuda chegou",
  emergency_called: "SAMU chamado",
};

export { spDate };
