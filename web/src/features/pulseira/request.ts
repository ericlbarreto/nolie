import { PERSON_ID } from "./../../lib/api";
import type { AckResult } from "./ack";

export const SOURCE = "pulseira-web";
export const POLL_MS = 400;
export const POLL_TRIES = 60;
export const NOT_UNDERSTOOD = "Não consegui entender agora.";

/** The query string of `POST /api/voice/v1/ingest/audio` (the clip itself is the body). */
export function audioQuery(o: { recordedAt: number; correctsUtteranceId?: string; personId?: string }): string {
  const q = new URLSearchParams({
    elder_id: o.personId ?? PERSON_ID, source: SOURCE, trigger: "button",
    recorded_at: new Date(o.recordedAt).toISOString(), mode: "async",
  });
  if (o.correctsUtteranceId) q.set("corrects_utterance_id", o.correctsUtteranceId);
  return q.toString();
}

export type Utterance = { status: "pending" | "running" | "done" | "failed"; transcript: string; result: AckResult | null };
export type PollStep =
  | { kind: "result"; result: AckResult; transcript: string }
  | { kind: "notice"; text: string }
  | { kind: "retry" };

/** What to do after one poll answer (`undefined` = the request failed). `tries` counts the polls already made. */
export function pollStep(u: Utterance | undefined, tries: number, max = POLL_TRIES): PollStep {
  if (u?.status === "done" && u.result) return { kind: "result", result: u.result, transcript: u.transcript };
  if (u?.status === "failed" || tries + 1 >= max) return { kind: "notice", text: NOT_UNDERSTOOD };
  return { kind: "retry" };
}
