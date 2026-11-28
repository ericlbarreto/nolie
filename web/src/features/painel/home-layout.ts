/**
 * Pure layout and date helpers for the Painel's day timeline and calendar. Times are São Paulo wall-clock
 * (UTC−03:00 all year), dates are YYYY-MM-DD in São Paulo.
 */

const SP_OFFSET_MS = 3 * 3_600_000;

/** Minutes since São Paulo midnight for an instant. */
export function minutesOfDay(iso: string): number {
  const sp = new Date(Date.parse(iso) - SP_OFFSET_MS);
  return sp.getUTCHours() * 60 + sp.getUTCMinutes();
}

/** YYYY-MM-DD of an instant in São Paulo. */
export function spDate(at: Date): string {
  return new Date(at.getTime() - SP_OFFSET_MS).toISOString().slice(0, 10);
}

/** The date `n` days after `date` (negative goes back). */
export function shiftDate(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const WEEKDAYS_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** "Hoje, 15 nov", "Ontem, 14 nov" or "Qui, 12 nov". */
export function dayLabel(date: string, today: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const tail = `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}`;
  if (date === today) return `Hoje, ${tail}`;
  if (date === shiftDate(today, -1)) return `Ontem, ${tail}`;
  return `${WEEKDAYS_SHORT[d.getUTCDay()]}, ${tail}`;
}

/** The weeks of a month, Sunday first; `null` pads the first and last week. `month` is 0-based. */
export function monthGrid(year: number, month: number): Array<Array<string | null>> {
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: Array<string | null> = Array.from({ length: first.getUTCDay() }, () => null);
  for (let d = 1; d <= days; d++) cells.push(`${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  const weeks: Array<Array<string | null>> = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/* ------------------------------------------------------------------ timeline */

export type TimelineKind = "recado" | "alerta";

export interface TimelineItem {
  id: string;
  /** ISO instant. */
  at: string;
  kind: TimelineKind;
  /** "9h12". */
  time: string;
  text: string;
  /** An alert that is still open. */
  open?: boolean;
  /** Where the badge leads; the Agente when omitted. */
  href?: string;
  /** A recado's category: the badge takes its colour. */
  category?: string;
}

/** The hours shown: 6h to 20h, widened to whole hours when something happened outside them. */
export function hourRange(items: TimelineItem[], nowMin: number | null): { start: number; end: number } {
  const mins = items.map((i) => minutesOfDay(i.at));
  if (nowMin !== null) mins.push(nowMin);
  const lo = Math.min(6 * 60, ...mins);
  const hi = Math.max(20 * 60, ...mins);
  return { start: Math.floor(lo / 60) * 60, end: Math.min(24 * 60, Math.ceil(hi / 60) * 60) };
}

/** Rough badge width in px for a time and text at 15px (the layout only needs to avoid overlaps). */
export function badgeWidth(time: string, text: string): number {
  return Math.round(44 + (time.length + text.length) * 7.6);
}

export interface PlacedItem extends TimelineItem {
  /** Center of the time on the axis, in px from the left. */
  x: number;
  /** Left edge of the badge, kept inside the track. */
  left: number;
  /** 0 is the row next to the axis; recados go up, alerts go down. */
  row: number;
}

const GAP = 10;
/** Rows per side before the rest folds into "+N" chips. */
export const MAX_ROWS = 4;
/** Hidden badges closer than this (px) share one "+N" chip. */
const FOLD_SPAN = 140;

export interface FoldChip {
  id: string;
  kind: TimelineKind;
  x: number;
  left: number;
  /** Always `MAX_ROWS`: the row right after the last full one. */
  row: number;
  count: number;
  href?: string;
}

/**
 * Places each badge on the first free row of its side: recados above the axis, alerts below. A badge starts at
 * its time and is pulled left only when it would leave the track. Past `MAX_ROWS`, nearby badges fold into one
 * "+N" chip so a busy day stays readable.
 */
export function placeItems(items: TimelineItem[], width: number, range: { start: number; end: number }): { placed: PlacedItem[]; folds: FoldChip[] } {
  const span = range.end - range.start;
  const sorted = [...items].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const rowsEnd: Record<TimelineKind, number[]> = { recado: [], alerta: [] };
  const placed: PlacedItem[] = [];
  const hidden: PlacedItem[] = [];
  for (const it of sorted) {
    const x = Math.round(((minutesOfDay(it.at) - range.start) / span) * width);
    const w = badgeWidth(it.time, it.text);
    // The badge's round icon (6px padding + 10px radius) sits right over its time.
    const left = Math.max(0, Math.min(x - 16, width - w));
    const ends = rowsEnd[it.kind];
    let row = ends.findIndex((end, i) => i < MAX_ROWS && end + GAP <= left);
    if (row === -1 && ends.length < MAX_ROWS) row = ends.length;
    if (row === -1) {
      hidden.push({ ...it, x, left, row: MAX_ROWS });
      continue;
    }
    ends[row] = left + w;
    placed.push({ ...it, x, left, row });
  }
  const folds: FoldChip[] = [];
  for (const h of hidden) {
    const last = folds.findLast((f) => f.kind === h.kind);
    if (last && h.x - last.x < FOLD_SPAN) last.count++;
    else folds.push({ id: `fold-${h.id}`, kind: h.kind, x: h.x, left: Math.max(0, Math.min(h.x - 16, width - 90)), row: MAX_ROWS, count: 1, href: h.href });
  }
  return { placed, folds };
}
