import { useCallback, useEffect, useRef } from "react";

/**
 * Sound and vibration for the possible-fall alert and the server's `ring` command. Browsers only allow audio
 * after a user gesture: with the API on, the page passes the microphone's AudioContext (created and resumed
 * on "Começar"), so one context serves listening, the clip and the beeps. Without it (the local demo) a context
 * is created on the first tap.
 */
export function useAlertFeedback(shared?: AudioContext) {
  const ctxRef = useRef<AudioContext | null>(null);
  const sharedRef = useRef(shared);
  sharedRef.current = shared;

  useEffect(() => {
    const unlock = () => {
      const shared = sharedRef.current;
      if (shared) {
        // Created after the mic prompt, outside the tap: iOS may keep it suspended until the next gesture.
        if (shared.state === "suspended") void shared.resume().catch(() => {});
        return;
      }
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
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const beep = useCallback((count: number) => {
    const ctx = sharedRef.current ?? ctxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + 0.02;
    for (let i = 0; i < count; i++) {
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
  }, []);

  /** The possible-fall alert: vibration and three beeps. */
  const alert = useCallback(() => {
    try {
      navigator.vibrate?.([300, 150, 300]);
    } catch {
      /* vibration unsupported */
    }
    beep(3);
  }, [beep]);

  /** The server's `ring` command: about three beeps a second for `seconds`. */
  const ring = useCallback(
    (seconds: number) => {
      try {
        navigator.vibrate?.(Array.from({ length: seconds * 2 }, (_, i) => (i % 2 ? 200 : 300)));
      } catch {
        /* vibration unsupported */
      }
      beep(Math.max(1, Math.round(seconds / 0.28)));
    },
    [beep],
  );

  return { alert, ring };
}

export { useFallSensor } from "./motion";
