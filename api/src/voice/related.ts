import type { EventRow } from "./store.js";
import { norm } from "./text.js";

/**
 * "Já apareceu antes": the earlier health messages of the same person about the same symptom or body part.
 * It only restates what was said and when (no trend, no cause); the screen shows the phrases and links to them.
 */

/** How far back the earlier messages are looked for, and how many are returned. */
export const RELATED_DAYS = 30;
export const RELATED_MAX = 3;
const DAY = 86400_000;
/** The types the screen files under "Saúde" (`CATEGORY` in person-routes.ts). */
const HEALTH_TYPES = new Set(["pain", "symptom", "cough", "urgent"]);

/** The normalized symptom and body part a message is about (empty when it names neither). */
export function healthKeys(e: Pick<EventRow, "type" | "details">): string[] {
  if (!HEALTH_TYPES.has(e.type)) return [];
  const d = (e.details ?? {}) as Record<string, unknown>;
  const keys: string[] = [];
  for (const k of ["symptom", "body_part"] as const) {
    const v = d[k];
    if (typeof v === "string" && norm(v)) keys.push(`${k}:${norm(v)}`);
  }
  // A cough is its own type and carries no symptom name.
  if (e.type === "cough" && keys.length === 0) keys.push("symptom:tosse");
  return keys;
}

export interface RelatedMessages {
  /** Up to `RELATED_MAX` earlier messages (newest first), inside `RELATED_DAYS` before this one. */
  related: Array<{ id: string; at: string; quote: string }>;
  /** How many times it came up in the 7 days up to this message, this one included ("3ª vez em 7 dias"). */
  related_count_7d: number;
}

/**
 * The messages in `candidates` that share a symptom or body part with `target`: same person, earlier than it,
 * not itself, not rejected and not still waiting for a caregiver's check.
 */
export function relatedMessages(target: EventRow, candidates: EventRow[]): RelatedMessages {
  const keys = new Set(healthKeys(target));
  if (keys.size === 0) return { related: [], related_count_7d: 0 };
  const t = new Date(target.occurred_at).getTime();
  const earlier = candidates
    .filter((e) => e.id !== target.id && e.elder_id === target.elder_id && e.status !== "rejected" && !(e.held && e.status === "pending"))
    .filter((e) => {
      const at = new Date(e.occurred_at).getTime();
      return at <= t && at >= t - RELATED_DAYS * DAY;
    })
    .filter((e) => healthKeys(e).some((k) => keys.has(k)))
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.seq - a.seq);
  const week = earlier.filter((e) => new Date(e.occurred_at).getTime() >= t - 7 * DAY).length;
  return {
    related: earlier.slice(0, RELATED_MAX).map((e) => ({ id: e.id, at: e.occurred_at, quote: e.raw_quote })),
    related_count_7d: week + 1,
  };
}
