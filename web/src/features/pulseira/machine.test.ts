import { describe, expect, it } from "vitest";
import type { IncidentView } from "@nolie/shared";
import {
  SIMULATED_FALL,
  adoptOpen,
  ajudaView,
  countdownSeconds,
  initialPulseira,
  isInAppBrowser,
  micDeniedText,
  pickIncident,
  resyncIncident,
  pulseiraReducer,
  statusLabel,
  type FallInfo,
  type PulseiraAction,
  type PulseiraState,
} from "./machine";

const SENSOR: FallInfo = { impact_g: 9.1, trigger: "strong", free_fall_ms: 180, thresholds_version: "phone-v1" };

function run(actions: PulseiraAction[], from: PulseiraState = initialPulseira) {
  const states: PulseiraState[] = [];
  let s = from;
  for (const a of actions) {
    s = pulseiraReducer(s, a);
    states.push(s);
  }
  return { state: s, emits: states.flatMap((x) => x.emit ?? []) };
}

const sensorFall = (now: number, seconds = 20): PulseiraAction => ({ type: "fall_detected", now, seconds, fall: SENSOR, verify: true });
const checked = (now: number, calm: boolean): PulseiraAction => ({ type: "fall_checked", now, calm, mad_g: 0.1, gyro_median_dps: 20 });

describe("pulseiraReducer: falls", () => {
  it("fall → checked calm → possivel_queda with deadline = now + seconds*1000", () => {
    const { state, emits } = run([sensorFall(1000, 25), checked(4000, true)]);
    expect(state).toMatchObject({ kind: "possivel_queda", startedAt: 4000, deadline: 4000 + 25_000, impact_g: 9.1 });
    expect(emits).toContainEqual({ kind: "send_fall", fall: SENSOR });
    expect(emits).toContainEqual({ kind: "send_checked", calm: true, mad_g: 0.1, gyro_median_dps: 20 });
  });

  it("the sensor fall waits in verifying until the check", () => {
    const { state } = run([sensorFall(1000)]);
    expect(state.kind).toBe("verifying");
  });

  it("checked calm:false → pronta (and still reports the check)", () => {
    const { state, emits } = run([sensorFall(1000), checked(4000, false)]);
    expect(state.kind).toBe("pronta");
    expect(emits).toContainEqual({ kind: "send_checked", calm: false, mad_g: 0.1, gyro_median_dps: 20 });
  });

  it("a simulated fall goes straight to the countdown and sends no check", () => {
    const { state, emits } = run([{ type: "fall_detected", now: 1000, seconds: 20, fall: SIMULATED_FALL, verify: false }]);
    expect(state).toMatchObject({ kind: "possivel_queda", startedAt: 1000, deadline: 21_000, impact_g: 8 });
    expect(SIMULATED_FALL).toEqual({ impact_g: 8.0, trigger: "strong", free_fall_ms: 0, thresholds_version: "simulated" });
    expect(emits.some((e) => e.kind === "send_checked")).toBe(false);
    // A late check (the sensor of the same phone) is ignored outside verifying.
    const late = pulseiraReducer(state, checked(3000, true));
    expect(late).toMatchObject({ kind: "possivel_queda", deadline: 21_000 });
    expect(late.emit).toBeUndefined();
  });

  const alarm = run([sensorFall(1000, 20), checked(4000, true)]).state;

  it("possivel_queda → im_ok → pronta (emits triage_answer ok)", () => {
    const s = pulseiraReducer(alarm, { type: "im_ok" });
    expect(s.kind).toBe("pronta");
    expect(s.emit).toEqual([{ kind: "triage_answer", answer: "ok" }]);
  });

  it("possivel_queda → help → ajuda_acionada (emits triage_answer help)", () => {
    const s = pulseiraReducer(alarm, { type: "help", now: 5000 });
    expect(s).toMatchObject({ kind: "ajuda_acionada", at: 5000 });
    expect(s.emit).toEqual([{ kind: "triage_answer", answer: "help" }]);
  });

  it("possivel_queda → timeout → ajuda_acionada and emits fall_confirmed once", () => {
    const { state, emits } = run([{ type: "timeout", now: 24_000 }, { type: "timeout", now: 25_000 }, { type: "help", now: 26_000 }], alarm);
    expect(state.kind).toBe("ajuda_acionada");
    expect(emits).toEqual([{ kind: "fall_confirmed", impact_g: 9.1 }]);
  });

  it("an early timeout is ignored", () => {
    const s = pulseiraReducer(alarm, { type: "timeout", now: 10_000 });
    expect(s.kind).toBe("possivel_queda");
    expect(s.emit).toBeUndefined();
  });

  it("fall_detected while analysing → verifying and segmenting paused once", () => {
    // The voice side may be analysing a phrase (pronta on the API page, gravando/anotado in the local demo): the fall wins.
    for (const from of [{ kind: "pronta" }, { kind: "gravando" }, { kind: "anotado" }] as PulseiraState[]) {
      const { state, emits } = run([sensorFall(1000), sensorFall(1500), sensorFall(2000)], from);
      expect(state.kind).toBe("verifying");
      expect(emits.filter((e) => e.kind === "pause_listening")).toHaveLength(1);
      expect(emits.filter((e) => e.kind === "send_fall")).toHaveLength(1);
    }
  });

  it("no check from the sensor → the alarm starts anyway and sends no invented check", () => {
    const { state, emits } = run([sensorFall(1000, 20), { type: "check_missing", now: 7000 }]);
    expect(state).toMatchObject({ kind: "possivel_queda", startedAt: 7000, deadline: 27_000 });
    expect(emits.some((e) => e.kind === "send_checked")).toBe(false);
    expect(pulseiraReducer(state, { type: "check_missing", now: 8000 }).kind).toBe("possivel_queda");
  });

  it("fall_dismissed (the incident ended elsewhere) goes back to pronta", () => {
    expect(pulseiraReducer(alarm, { type: "fall_dismissed" }).kind).toBe("pronta");
    expect(pulseiraReducer({ kind: "ajuda_acionada", at: 1 }, { type: "fall_dismissed" }).kind).toBe("pronta");
    expect(pulseiraReducer({ kind: "verifying", startedAt: 1, seconds: 20, impact_g: 9 }, { type: "fall_dismissed" }).kind).toBe("pronta");
  });

  it("an emit belongs only to the action that made it", () => {
    const s = pulseiraReducer(alarm, { type: "im_ok" });
    expect(pulseiraReducer(s, { type: "im_ok" }).emit).toBeUndefined();
  });
});

describe("pulseiraReducer: an open incident left by a reload", () => {
  const adopt = (now: number, seconds = 20): PulseiraAction => ({ type: "adopt_open", now, seconds, impact_g: 8 });

  it("adopt from pronta → possivel_queda with a fresh deadline and nothing sent", () => {
    const { state, emits } = run([adopt(5000, 25)]);
    expect(state).toMatchObject({ kind: "possivel_queda", startedAt: 5000, deadline: 5000 + 25_000, impact_g: 8 });
    expect(emits).toEqual([]);
  });

  it("adopt is ignored while already in a fall", () => {
    for (const from of [
      run([sensorFall(1000)]).state,
      run([sensorFall(1000), checked(2000, true)]).state,
      run([sensorFall(1000), { type: "help", now: 2000 }]).state,
    ]) {
      const next = pulseiraReducer(from, adopt(9000));
      expect(next.kind).toBe(from.kind);
      expect(next.emit).toBeUndefined();
      if (from.kind === "possivel_queda") expect(next).toMatchObject({ startedAt: from.startedAt, deadline: from.deadline });
    }
  });

  it("silence after adopt emits fall_confirmed exactly once", () => {
    const { state, emits } = run([adopt(0, 20), { type: "timeout", now: 19_000 }, { type: "timeout", now: 20_000 }, { type: "timeout", now: 30_000 }]);
    expect(state.kind).toBe("ajuda_acionada");
    expect(emits).toEqual([{ kind: "fall_confirmed", impact_g: 8 }]);
  });

  it("after adopt, Estou bem cancels and Preciso de ajuda escalates", () => {
    expect(run([adopt(0), { type: "im_ok" }]).emits).toEqual([{ kind: "triage_answer", answer: "ok" }]);
    expect(run([adopt(0), { type: "help", now: 1 }]).emits).toEqual([{ kind: "triage_answer", answer: "help" }]);
  });
});

describe("pulseiraReducer: local demo stays as before", () => {
  it("speech → gravando → anotado → cancel → pronta", () => {
    const { state } = run([{ type: "speech_detected" }, { type: "speech_ended" }, { type: "cancel" }]);
    expect(state.kind).toBe("pronta");
  });
  it("a no-op keeps the same state object (timers are not restarted)", () => {
    const g = pulseiraReducer(initialPulseira, { type: "speech_detected" });
    expect(pulseiraReducer(g, { type: "speech_detected" })).toBe(g);
  });
  it("help during the countdown, then reset", () => {
    const { state } = run([{ type: "fall_detected", now: 0, seconds: 30, fall: SIMULATED_FALL, verify: false }, { type: "help", now: 1 }, { type: "reset" }]);
    expect(state.kind).toBe("pronta");
  });
});

describe("page helpers", () => {
  it("countdownSeconds: the policy's triage_wait_s, 20 when missing", () => {
    expect(countdownSeconds({ triage_wait_s: 35 })).toBe(35);
    expect(countdownSeconds(undefined)).toBe(20);
    expect(countdownSeconds({ triage_wait_s: 0 })).toBe(20);
    expect(countdownSeconds({})).toBe(20);
  });

  it("statusLabel", () => {
    expect(statusLabel("online")).toBe("Conectada ao painel");
    expect(statusLabel("offline")).toBe("Sem conexão");
    expect(statusLabel("connecting")).toBe("Sem conexão");
  });

  it("micDeniedText: Safari path on iOS, the padlock elsewhere", () => {
    expect(micDeniedText("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1")).toBe(
      "O microfone está desligado. Para ligar: Ajustes > Safari > Microfone.",
    );
    expect(micDeniedText("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36")).toBe(
      "O microfone está desligado. Para ligar: toque no cadeado ao lado do endereço.",
    );
  });

  it("isInAppBrowser", () => {
    expect(isInAppBrowser("Mozilla/5.0 (iPhone) Instagram 300.0")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (iPhone) [FBAN/FBIOS;FBAV/400]")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14; wv) Chrome/120")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17.0 Mobile Safari/604.1")).toBe(false);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36")).toBe(false);
  });

  const inc = (o: Partial<IncidentView>): IncidentView =>
    ({ id: "inc_1", person_id: "person_seu_jose", device_id: "wristband-001", type: "fall", status: "escalating", opened_at: "2026-11-24T12:00:00.000Z", updated_at: "2026-11-24T12:00:00.000Z", sensor_trace: {}, repeats: [], timeline: [], ...o }) as IncidentView;

  it("pickIncident: this wristband's open incident, then only updates of that one", () => {
    expect(pickIncident(undefined, inc({ device_id: "wristband-002" }), "wristband-001")).toBeUndefined();
    // A late "closed" push of an older incident is not taken as the current one.
    expect(pickIncident(undefined, inc({ status: "resolved" }), "wristband-001")).toBeUndefined();
    const first = pickIncident(undefined, inc({}), "wristband-001");
    expect(first?.id).toBe("inc_1");
    expect(pickIncident(first, inc({ id: "inc_0", status: "resolved" }), "wristband-001")).toBe(first);
    expect(pickIncident(first, inc({ status: "resolved" }), "wristband-001")?.status).toBe("resolved");
  });

  it("ajudaView: steps when the server told us, a waiting line after 10 s without", () => {
    expect(ajudaView(undefined, 0, 9_000)).toBe("sending");
    expect(ajudaView(undefined, 0, 10_000)).toBe("waiting");
    expect(ajudaView(inc({}), 0, 60_000)).toBe("steps");
  });

  it("resyncIncident: a fetched incident goes through pickIncident and a closed one ends the fall", () => {
    const tracked = inc({});
    // Resolved while the socket was down: the fetch brings the final state and the wristband leaves "ajuda".
    expect(resyncIncident(tracked, inc({ status: "resolved" }), "wristband-001")).toEqual({ incident: inc({ status: "resolved" }), action: { type: "fall_dismissed" } });
    // Still escalating: keep waiting.
    expect(resyncIncident(tracked, inc({ status: "acknowledged" }), "wristband-001")).toEqual({ incident: inc({ status: "acknowledged" }) });
    // The tracked incident no longer exists (404, reset): the fall is over.
    expect(resyncIncident(tracked, "gone", "wristband-001")).toEqual({ incident: tracked, action: { type: "fall_dismissed" } });
    // Nothing tracked yet: the open incident of the overview is adopted, a closed or foreign one is not.
    expect(resyncIncident(undefined, inc({}), "wristband-001")).toEqual({ incident: inc({}) });
    expect(resyncIncident(undefined, inc({ status: "resolved" }), "wristband-001")).toEqual({ incident: undefined });
    expect(resyncIncident(undefined, "gone", "wristband-001")).toEqual({ incident: undefined });
    expect(resyncIncident(tracked, inc({ id: "inc_9", status: "resolved" }), "wristband-001")).toEqual({ incident: tracked });
  });

  it("adoptOpen: only this wristband's incident still waiting for an answer", () => {
    expect(adoptOpen(inc({ status: "detected", sensor_trace: { impact_g: 9.1 } }), "wristband-001", 100, 20)).toEqual({ type: "adopt_open", now: 100, seconds: 20, impact_g: 9.1 });
    expect(adoptOpen(inc({ status: "alarm" }), "wristband-001", 100, 20)).toEqual({ type: "adopt_open", now: 100, seconds: 20, impact_g: 0 });
    expect(adoptOpen(inc({ status: "escalating" }), "wristband-001", 100, 20)).toBeUndefined();
    expect(adoptOpen(inc({ status: "resolved" }), "wristband-001", 100, 20)).toBeUndefined();
    expect(adoptOpen(inc({ status: "alarm", device_id: "wristband-002" }), "wristband-001", 100, 20)).toBeUndefined();
    expect(adoptOpen(null, "wristband-001", 100, 20)).toBeUndefined();
  });
});
