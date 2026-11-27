/** The "ack window" after a phrase is understood: A confirms (Certo), B rejects (Corrigir), or the time runs out. */
export type AckEvent = { id: string };
export type AckResult = {
  events: AckEvent[];
  ack: { title: string; subtitle: string };
  urgent?: boolean;
  needs_confirmation?: boolean;
  commit_in_seconds?: number;
};
export type AckEmit = { kind: "confirm" | "reject"; eventIds: string[] };
export type AckState = {
  /** The open window, if any. */
  open?: { utteranceId: string; result: AckResult; endsAt: number };
  /** After "Corrigir": the next phrase corrects this utterance. Cleared by `corrected`. */
  correctNext?: string;
  /** What the caller must send to the server because of the last action. Only set by that action. */
  emit?: AckEmit;
};
export type AckAction =
  | { type: "result"; utteranceId: string; result: AckResult; now: number; transcript?: string }
  | { type: "pressA" }
  | { type: "pressB" }
  | { type: "tick"; now: number }
  | { type: "corrected" }
  /** A send that consumed the correction failed: put it back so it is not lost. */
  | { type: "restoreCorrection"; utteranceId: string };

export const initialAck: AckState = {};

export function ackReducer(state: AckState, action: AckAction): AckState {
  const base: AckState = { open: state.open, correctNext: state.correctNext };
  switch (action.type) {
    case "result": {
      // An empty result (nothing understood, nothing said) closes by itself as ok; nothing to confirm.
      if (!action.result.events.length && !(action.transcript ?? "x").trim()) return base.correctNext ? { correctNext: base.correctNext } : {};
      const ms = (action.result.commit_in_seconds ?? 10) * 1000;
      return { ...base, open: { utteranceId: action.utteranceId, result: action.result, endsAt: action.now + ms } };
    }
    case "pressA":
      if (!state.open) return base;
      return { correctNext: base.correctNext, emit: { kind: "confirm", eventIds: state.open.result.events.map((e) => e.id) } };
    case "pressB":
      if (!state.open) return base;
      return { correctNext: state.open.utteranceId, emit: { kind: "reject", eventIds: state.open.result.events.map((e) => e.id) } };
    case "tick":
      return state.open && action.now >= state.open.endsAt ? { correctNext: base.correctNext } : base;
    case "corrected":
      return { open: base.open };
    case "restoreCorrection":
      return { ...base, correctNext: base.correctNext ?? action.utteranceId };
  }
}
