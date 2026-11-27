/** São Paulo is UTC-3 all year (no daylight saving since 2019), the same fixed offset `api/src/voice` uses. */
const SP_OFFSET_MS = 3 * 3600_000;

/** The São Paulo calendar day, hour (0 to 23) and weekday (0 = Sunday) of a moment. */
export function spParts(at: Date): { ymd: string; hour: number; weekday: number } {
  const d = new Date(at.getTime() - SP_OFFSET_MS);
  return { ymd: d.toISOString().slice(0, 10), hour: d.getUTCHours(), weekday: d.getUTCDay() };
}

/** The São Paulo calendar day (YYYY-MM-DD) of a moment. */
export const spYmd = (at: string | Date): string => new Date(new Date(at).getTime() - SP_OFFSET_MS).toISOString().slice(0, 10);

export const ddmm = (ymd: string): string => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

/** The last `days` São Paulo days ending on the day of `now`, oldest first. */
export function lastDays(now: Date, days: number): string[] {
  const end = new Date(`${spYmd(now)}T00:00:00Z`).getTime();
  return Array.from({ length: days }, (_, i) => new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

/** The start (UTC ISO) of the window of the last `days` São Paulo days. */
export const sinceIso = (now: Date, days: number): string => new Date(`${lastDays(now, days)[0]}T00:00:00-03:00`).toISOString();
