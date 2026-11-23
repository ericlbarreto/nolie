function toUtcStamp(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}00Z`;
}
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

export function buildIcs(e: { uid: string; title: string; startIso: string; durationMin?: number; description?: string; now: Date }): string {
  const end = new Date(new Date(e.startIso).getTime() + (e.durationMin ?? 60) * 60_000).toISOString();
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nolie//Escuta Ativa//PT-BR",
    "BEGIN:VEVENT",
    `UID:${e.uid}@nolie`,
    `DTSTAMP:${toUtcStamp(e.now.toISOString())}`,
    `DTSTART:${toUtcStamp(e.startIso)}`,
    `DTEND:${toUtcStamp(end)}`,
    `SUMMARY:${esc(e.title)}`,
    ...(e.description ? [`DESCRIPTION:${esc(e.description)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
