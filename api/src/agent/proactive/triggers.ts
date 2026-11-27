import type { EventRow } from "../../voice/store.js";
import type { AgentData } from "../data.js";
import { ddmm, sinceIso, spParts, spYmd } from "../time.js";

export type Candidate =
  | { kind: "recurring"; key: string; label: string; count: number; items: { day: string; quote: string }[] }
  | { kind: "medicine_pending"; key: string; quote: string; hours: number; owner: string | null }
  | { kind: "weekly"; key: string; text: string };

export const RECURRENCE_MIN = 3;
const MEDICINE_MIN_HOURS = 24;
const WEEK_BUCKET_MS = 7 * 86_400_000;

const counted = (e: EventRow) => !(e.held && e.status === "pending");

function labelOf(e: EventRow): string | undefined {
  const d = e.details as Record<string, unknown>;
  if (e.type === "pain") return typeof d.body_part === "string" && d.body_part ? `dor (${d.body_part})` : "dor";
  if (e.type === "symptom" && typeof d.symptom === "string" && d.symptom) return d.symptom;
  if (e.type === "cough") return "tosse";
  return undefined;
}

async function recurring(data: AgentData, now: Date): Promise<Candidate[]> {
  const events = (await data.events(sinceIso(now, 7), now.toISOString())).filter(counted).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const groups = new Map<string, EventRow[]>();
  for (const e of events) {
    const label = labelOf(e);
    if (label) groups.set(label, [...(groups.get(label) ?? []), e]);
  }
  const bucket = Math.floor(now.getTime() / WEEK_BUCKET_MS); // one nudge per label per 7-day bucket
  return [...groups.entries()]
    .filter(([, rows]) => rows.length >= RECURRENCE_MIN)
    .map(([label, rows]) => ({
      kind: "recurring" as const,
      key: `${label}:${bucket}`,
      label,
      count: rows.length,
      items: rows.slice(-3).map((r) => ({ day: ddmm(spYmd(r.occurred_at)), quote: r.raw_quote })),
    }));
}

async function medicinePending(data: AgentData, now: Date): Promise<Candidate[]> {
  const [events, todos, names] = await Promise.all([data.events(sinceIso(now, 7), now.toISOString()), data.todos(), data.caregiverNames()]);
  const out: Candidate[] = [];
  for (const e of events.filter(counted).filter((x) => x.type === "medication_out")) {
    const hours = Math.floor((now.getTime() - new Date(e.occurred_at).getTime()) / 3_600_000);
    if (hours < MEDICINE_MIN_HOURS) continue;
    const todo = todos.find((t) => t.source_event_id === e.id && !t.done);
    if (!todo) continue;
    const owner = todo.owner_kind === "person" && todo.owner_id ? (names.get(todo.owner_id) ?? null) : null;
    out.push({ kind: "medicine_pending", key: todo.id, quote: e.raw_quote, hours, owner });
  }
  return out;
}

async function weekly(data: AgentData, now: Date): Promise<Candidate[]> {
  const { ymd, hour, weekday } = spParts(now);
  if (weekday !== 0 || hour !== 18) return [];
  const text = (await data.week()).trim();
  return text ? [{ kind: "weekly", key: ymd, text }] : [];
}

/** What is worth telling the family right now. Facts only: nothing here reads anything into what he said. */
export async function detect(data: AgentData, now: Date): Promise<Candidate[]> {
  return [...(await recurring(data, now)), ...(await medicinePending(data, now)), ...(await weekly(data, now))];
}
