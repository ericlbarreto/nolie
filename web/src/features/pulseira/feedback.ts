import { useEffect, useRef } from "react";

/**
 * Sound and vibration for the possible-fall alert. Browsers only allow audio
 * after a user gesture, so the AudioContext is created on the first tap.
 */
export function useAlertFeedback() {
  const ctxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    const unlock = () => {
      if (ctxRef.current) return;
      const Ctor =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        ctxRef.current = new Ctor();
        void ctxRef.current.resume();
      } catch {
        /* audio unavailable: stay silent */
      }
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  return function alert() {
    try {
      navigator.vibrate?.([300, 150, 300]);
    } catch {
      /* vibration unsupported */
    }
    const ctx = ctxRef.current;
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.02;
    for (let i = 0; i < 3; i++) {
      const start = t0 + i * 0.28;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    }
  };
}

/**
 * TODO(fall-sensor): read DeviceMotion on the phone and call `onFall` when the
 * v2 detector thresholds are crossed (see docs/03-fall-detection.md). Not
 * implemented yet: "Simular queda" is the only trigger for now.
 */
export function useFallSensor(_onFall: () => void): void {
  // Intentionally empty.
}
