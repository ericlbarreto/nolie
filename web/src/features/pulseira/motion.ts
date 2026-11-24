import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Fall detector for a phone held or worn as the virtual wristband. Same rule as
 * the firmware v2 (firmware/wristband/detector.cpp, docs/03-fall-detection.md),
 * labelled "phone-v1" because it is calibrated separately for a phone.
 */
export const PHONE_THRESHOLDS_VERSION = "phone-v1";

const IMPACT_HARD_G = 7.5;
const IMPACT_SOFT_G = 5.0;
const FREEFALL_G = 0.6;
const FREEFALL_MIN_MS = 150;
const FREEFALL_LOOKBACK_MS = 600;
const SETTLE_MS = 1000;
const WINDOW_MS = 2000;
const ACTIVE_MAD_G = 0.3;
const ACTIVE_GYRO_DPS = 250;
const REFRACTORY_MS = 5000;

export type FallOutput =
  | { kind: "detected"; impact_g: number; trigger: "strong" | "free_fall_impact"; free_fall_ms: number }
  | { kind: "checked"; mad_g: number; gyro_median_dps: number; calm: boolean };

export type MotionSample = { t: number; g: number; gyroDps: number | null };

export function createFallDetector() {
  let state: "monitor" | "settle" | "check" = "monitor";
  let ring: { t: number; low: boolean }[] = [];
  let since = 0;
  let detectedAt = -Infinity;
  let devSum = 0;
  let n = 0;
  let gyro: number[] = [];

  function freeFallMs(now: number): number {
    let total = 0;
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1];
      const b = ring[i];
      if (a && b && now - b.t <= FREEFALL_LOOKBACK_MS && b.low) total += b.t - a.t;
    }
    return total;
  }

  function push(s: MotionSample): FallOutput | undefined {
    ring.push({ t: s.t, low: s.g < FREEFALL_G });
    while (ring.length > 2 && s.t - (ring[1]?.t ?? s.t) > FREEFALL_LOOKBACK_MS) ring.shift();

    if (state === "monitor") {
      if (s.t - detectedAt < REFRACTORY_MS) return undefined;
      const ff = freeFallMs(s.t);
      const strong = s.g >= IMPACT_HARD_G;
      const medium = !strong && s.g >= IMPACT_SOFT_G && ff >= FREEFALL_MIN_MS;
      if (!strong && !medium) return undefined;
      state = "settle";
      since = s.t;
      detectedAt = s.t;
      return {
        kind: "detected",
        impact_g: s.g,
        trigger: strong ? "strong" : "free_fall_impact",
        free_fall_ms: Math.round(ff),
      };
    }

    if (state === "settle") {
      if (s.t - since >= SETTLE_MS) {
        state = "check";
        since = s.t;
        devSum = 0;
        n = 0;
        gyro = [];
      }
      return undefined;
    }

    devSum += Math.abs(s.g - 1);
    n++;
    if (s.gyroDps !== null) gyro.push(s.gyroDps);
    if (s.t - since < WINDOW_MS) return undefined;
    state = "monitor";
    const mad = n > 0 ? devSum / n : 0;
    const sorted = [...gyro].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    return { kind: "checked", mad_g: mad, gyro_median_dps: median, calm: mad < ACTIVE_MAD_G && median < ACTIVE_GYRO_DPS };
  }

  return { push };
}

export type MotionState = "off" | "on" | "denied" | "unsupported";

/** With the sensor "on" but no motion event for this long, the detection is shown as unavailable. */
export const SILENT_SENSOR_MS = 3000;

export function motionErrorState(err: unknown): MotionState {
  const name = (err as { name?: string } | null)?.name;
  return name === "NotAllowedError" ? "denied" : "unsupported";
}

type MotionCtor = typeof DeviceMotionEvent & { requestPermission?: () => Promise<"granted" | "denied"> };

/**
 * Reads DeviceMotion and reports the detector's outputs. `enable` must be called
 * from a tap: on iOS, `requestPermission()` has to be the first call in the handler.
 */
export function useFallSensor(onOutput: (o: FallOutput) => void): { state: MotionState; enable: () => Promise<void> } {
  const [state, setState] = useState<MotionState>("off");
  const cb = useRef(onOutput);
  cb.current = onOutput;
  const detector = useRef<ReturnType<typeof createFallDetector> | null>(null);
  const listener = useRef<((e: DeviceMotionEvent) => void) | null>(null);
  const mounted = useRef(true);
  const silence = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const enable = useCallback(async () => {
    if (typeof window === "undefined" || typeof DeviceMotionEvent === "undefined") {
      setState("unsupported");
      return;
    }
    try {
      const ctor = DeviceMotionEvent as MotionCtor;
      if (typeof ctor.requestPermission === "function") {
        const result = await ctor.requestPermission();
        if (!mounted.current) return;
        if (result !== "granted") {
          setState("denied");
          return;
        }
      }
      // The permission may resolve after the page left: never attach a listener nobody removes.
      if (listener.current || !mounted.current) return;
      detector.current = createFallDetector();
      let seen = false;
      listener.current = (e) => {
        const a = e.accelerationIncludingGravity;
        if (!a || a.x == null || a.y == null || a.z == null) return;
        if (!seen) {
          seen = true;
          clearTimeout(silence.current);
          setState("on");
        }
        const r = e.rotationRate;
        const gyroDps =
          r && r.alpha != null && r.beta != null && r.gamma != null ? Math.hypot(r.alpha, r.beta, r.gamma) : null;
        const out = detector.current?.push({
          t: performance.now(),
          g: Math.hypot(a.x, a.y, a.z) / 9.80665,
          gyroDps,
        });
        if (out) cb.current(out);
      };
      window.addEventListener("devicemotion", listener.current);
      setState("on");
      // "On" but silent (a desktop, a blocked sensor): say the detection is unavailable. A late event turns it back on.
      silence.current = setTimeout(() => {
        if (!seen && mounted.current) setState("unsupported");
      }, SILENT_SENSOR_MS);
    } catch (err) {
      if (mounted.current) setState(motionErrorState(err));
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(silence.current);
      if (listener.current) window.removeEventListener("devicemotion", listener.current);
      listener.current = null;
    };
  }, []);

  return { state, enable };
}
