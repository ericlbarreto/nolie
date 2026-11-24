import type { IncidentView } from "@nolie/shared";
import { isFinal } from "../painel/map";

/**
 * State machine of the virtual wristband, plus the small pure decisions of the /pulseira page.
 *
 * The wristband listens all the time (D13): there is no "tap to talk". In the local demo,
 * "Gravando" starts by itself when speech is detected and ends by itself after a pause.
 * A fall wins over whatever the listening side is doing.
 *
 * The reducer never talks to the server: it returns `emit`, the effects the page must run because of
 * that one action (send an event, pause the phrase cutting). `emit` is never carried to the next state.
 */
/** How long "Gravando" lasts before the pause is "detected" (local demo). */
export const RECORDING_MS = 3000;
/** How long the "Anotei" confirmation stays before going back to listening (local demo). */
export const NOTED_MS = 4000;
/** Used when the escalation policy cannot be read (same default as the server, `api/src/routes/policy.ts`). */
export const DEFAULT_TRIAGE_WAIT_S = 20;
/** "Ajuda acionada" without any update from the server for this long shows the waiting line. */
export const AJUDA_WAIT_MS = 10_000;
/** The check arrives about 3 s after the impact; past this, the page stops waiting for it. */
export const CHECK_WAIT_MS = 6_000;

export type FallInfo = {
  impact_g: number;
  trigger: "strong" | "free_fall_impact";
  free_fall_ms: number;
  thresholds_version: string;
};

/** What "Simular queda" sends. No sensor values are invented: no `fall_checked` follows. */
export const SIMULATED_FALL: FallInfo = { impact_g: 8.0, trigger: "strong", free_fall_ms: 0, thresholds_version: "simulated" };

export type PulseiraEffect =
  | { kind: "pause_listening" }
  | { kind: "send_fall"; fall: FallInfo }
  | { kind: "send_checked"; calm: boolean; mad_g: number; gyro_median_dps: number }
  | { kind: "triage_answer"; answer: "ok" | "help" }
  | { kind: "fall_confirmed"; impact_g: number };

type Kind =
  | { kind: "pronta" }
  | { kind: "gravando" }
  | { kind: "anotado" }
  /** Impact seen by the sensor; waiting for the stillness check before the alarm. */
  | { kind: "verifying"; startedAt: number; seconds: number; impact_g: number }
  | { kind: "possivel_queda"; startedAt: number; deadline: number; impact_g: number }
  | { kind: "ajuda_acionada"; at: number };

export type PulseiraState = Kind & { emit?: PulseiraEffect[] };

export type PulseiraAction =
  | { type: "speech_detected" }
  | { type: "speech_ended" }
  | { type: "cancel" }
  /** `seconds`: the answer window. `verify`: a sensor fall waits for `fall_checked`; a simulated one does not. */
  | { type: "fall_detected"; now: number; seconds: number; fall: FallInfo; verify: boolean }
  | { type: "fall_checked"; now: number; calm: boolean; mad_g: number; gyro_median_dps: number }
  /** The sensor went quiet before its check (page hidden, events stopped): alarm anyway, with no invented values. */
  | { type: "check_missing"; now: number }
  /** The incident ended somewhere else (a caregiver closed it): back to listening, nothing to send. */
  | { type: "fall_dismissed" }
  /**
   * An incident of this wristband is still open from before a reload or a closed tab (the server has no triage
   * timer): take it back with a fresh answer window. Nothing is sent now; the answer or the silence closes it.
   */
  | { type: "adopt_open"; now: number; seconds: number; impact_g: number }
  | { type: "im_ok" }
  | { type: "help"; now: number }
  | { type: "timeout"; now: number }
  | { type: "reset" };

export const initialPulseira: PulseiraState = { kind: "pronta" };

const inFall = (s: PulseiraState) => s.kind === "verifying" || s.kind === "possivel_queda" || s.kind === "ajuda_acionada";

export function pulseiraReducer(state: PulseiraState, action: PulseiraAction): PulseiraState {
  // A no-op returns the same object (so timers keyed on it keep running), minus a stale emit.
  const same = (): PulseiraState => {
    if (!state.emit) return state;
    const { emit: _drop, ...rest } = state;
    return rest as PulseiraState;
  };
  switch (action.type) {
    case "speech_detected":
      // Re-recording is allowed from "anotado" (the "Corrigir" action).
      return state.kind === "pronta" || state.kind === "anotado" ? { kind: "gravando" } : same();
    case "speech_ended":
      return state.kind === "gravando" ? { kind: "anotado" } : same();
    case "cancel":
      return state.kind === "gravando" || state.kind === "anotado" ? { kind: "pronta" } : same();
    case "fall_detected": {
      if (inFall(state)) return same();
      const emit: PulseiraEffect[] = [{ kind: "pause_listening" }, { kind: "send_fall", fall: action.fall }];
      const { now, seconds } = action;
      const impact_g = action.fall.impact_g;
      return action.verify
        ? { kind: "verifying", startedAt: now, seconds, impact_g, emit }
        : { kind: "possivel_queda", startedAt: now, deadline: now + seconds * 1000, impact_g, emit };
    }
    case "fall_checked": {
      if (state.kind !== "verifying") return same();
      const emit: PulseiraEffect[] = [{ kind: "send_checked", calm: action.calm, mad_g: action.mad_g, gyro_median_dps: action.gyro_median_dps }];
      return action.calm
        ? { kind: "possivel_queda", startedAt: action.now, deadline: action.now + state.seconds * 1000, impact_g: state.impact_g, emit }
        : { kind: "pronta", emit };
    }
    case "check_missing":
      return state.kind === "verifying"
        ? { kind: "possivel_queda", startedAt: action.now, deadline: action.now + state.seconds * 1000, impact_g: state.impact_g }
        : same();
    case "fall_dismissed":
      return inFall(state) ? { kind: "pronta" } : same();
    case "adopt_open": {
      if (inFall(state)) return same();
      const { now, seconds, impact_g } = action;
      return { kind: "possivel_queda", startedAt: now, deadline: now + seconds * 1000, impact_g };
    }
    case "im_ok":
      return state.kind === "possivel_queda" ? { kind: "pronta", emit: [{ kind: "triage_answer", answer: "ok" }] } : same();
    case "help":
      return state.kind === "possivel_queda" || state.kind === "verifying"
        ? { kind: "ajuda_acionada", at: action.now, emit: [{ kind: "triage_answer", answer: "help" }] }
        : same();
    case "timeout":
      // Silent fall: nobody answered in time. The server has no timer, so the page confirms it (Decision 1).
      return state.kind === "possivel_queda" && action.now >= state.deadline
        ? { kind: "ajuda_acionada", at: action.now, emit: [{ kind: "fall_confirmed", impact_g: state.impact_g }] }
        : same();
    case "reset":
      return { kind: "pronta" };
  }
}

/* ------------------------------------------------------------------ page decisions */

/** The answer window: `triage_wait_s` from the escalation policy, 20 s when it is missing (404, no API). */
export function countdownSeconds(policy: { triage_wait_s?: number } | undefined): number {
  const s = policy?.triage_wait_s;
  return typeof s === "number" && Number.isFinite(s) && s > 0 ? s : DEFAULT_TRIAGE_WAIT_S;
}

export type ConnStatus = "connecting" | "online" | "offline";
export const statusLabel = (s: ConnStatus) => (s === "online" ? "Conectada ao painel" : "Sem conexão");

const isIos = (ua: string) => /iPhone|iPad|iPod/.test(ua);

export function micDeniedText(ua: string): string {
  return isIos(ua)
    ? "O microfone está desligado. Para ligar: Ajustes > Safari > Microfone."
    : "O microfone está desligado. Para ligar: toque no cadeado ao lado do endereço.";
}

/** Facebook, Instagram, Line, LinkedIn, TikTok and Android WebViews do not give the page the sensors or the mic reliably. */
export function isInAppBrowser(ua: string): boolean {
  return /FBAN|FBAV|Instagram|Line\/|LinkedInApp|musical_ly|BytedanceWebview|; wv\)/.test(ua);
}

/**
 * Follows the incident of this wristband from `/ws/dashboard` pushes. The first one taken must be open (a late
 * "closed" push of an older incident is not ours); after that, only updates of the same incident count.
 */
export function pickIncident(prev: IncidentView | undefined, inc: IncidentView, deviceId: string): IncidentView | undefined {
  if (inc.device_id !== deviceId) return prev;
  if (prev) return inc.id === prev.id ? inc : prev;
  return isFinal(inc.status) ? undefined : inc;
}

/**
 * Resync after the dashboard socket was down (reconnect, page back to the front, slow poll): the incident fetched
 * from the server (`GET /api/incidents/:id`, or the overview's open one when none is tracked yet) goes through
 * `pickIncident`; if the tracked one closed meanwhile, or no longer exists ("gone"), the fall is over.
 */
export function resyncIncident(
  prev: IncidentView | undefined,
  fetched: IncidentView | "gone",
  deviceId: string,
): { incident: IncidentView | undefined; action?: PulseiraAction } {
  if (fetched === "gone") return prev ? { incident: prev, action: { type: "fall_dismissed" } } : { incident: undefined };
  const incident = pickIncident(prev, fetched, deviceId);
  return incident && isFinal(incident.status) ? { incident, action: { type: "fall_dismissed" } } : { incident };
}

/**
 * After a reload or a closed tab: the open incident of this wristband that still waits for an answer
 * (`detected` or `alarm`) becomes an `adopt_open` with a fresh window. Anything else is left alone.
 */
export function adoptOpen(
  inc: IncidentView | null | undefined,
  deviceId: string,
  now: number,
  seconds: number,
): Extract<PulseiraAction, { type: "adopt_open" }> | undefined {
  if (!inc || inc.device_id !== deviceId || (inc.status !== "detected" && inc.status !== "alarm")) return undefined;
  return { type: "adopt_open", now, seconds, impact_g: inc.sensor_trace?.impact_g ?? 0 };
}

/** "Ajuda acionada": the real steps once the server sent them, a waiting line after 10 s without. */
export function ajudaView(incident: IncidentView | undefined, enteredAt: number, now: number): "steps" | "waiting" | "sending" {
  if (incident) return "steps";
  return now - enteredAt >= AJUDA_WAIT_MS ? "waiting" : "sending";
}
