/**
 * State machine of the virtual wristband.
 *
 * The wristband listens all the time (D13): there is no "tap to talk".
 * "Gravando" starts by itself when speech is detected and ends by itself
 * after a pause.
 */
export const COUNTDOWN_SECONDS = 30;
/** How long "Gravando" lasts before the pause is "detected". */
export const RECORDING_MS = 3000;
/** How long the "Anotei" confirmation stays before going back to listening. */
export const NOTED_MS = 4000;

export type PulseiraState =
  | { kind: "pronta" }
  | { kind: "gravando" }
  | { kind: "anotado" }
  | { kind: "possivel_queda"; startedAt: number; deadline: number }
  | { kind: "ajuda_acionada"; at: number };

export type PulseiraAction =
  | { type: "speech_detected" }
  | { type: "speech_ended" }
  | { type: "cancel" }
  | { type: "fall_detected"; now: number }
  | { type: "im_ok" }
  | { type: "help"; now: number }
  | { type: "reset" };

export const initialPulseira: PulseiraState = { kind: "pronta" };

export function pulseiraReducer(state: PulseiraState, action: PulseiraAction): PulseiraState {
  switch (action.type) {
    case "speech_detected":
      // Re-recording is allowed from "anotado" (the "Corrigir" action).
      return state.kind === "pronta" || state.kind === "anotado" ? { kind: "gravando" } : state;
    case "speech_ended":
      return state.kind === "gravando" ? { kind: "anotado" } : state;
    case "cancel":
      return state.kind === "gravando" || state.kind === "anotado" ? { kind: "pronta" } : state;
    case "fall_detected":
      return state.kind === "possivel_queda" || state.kind === "ajuda_acionada"
        ? state
        : { kind: "possivel_queda", startedAt: action.now, deadline: action.now + COUNTDOWN_SECONDS * 1000 };
    case "im_ok":
      return state.kind === "possivel_queda" ? { kind: "pronta" } : state;
    case "help":
      return state.kind === "possivel_queda" ? { kind: "ajuda_acionada", at: action.now } : state;
    case "reset":
      return { kind: "pronta" };
  }
}
