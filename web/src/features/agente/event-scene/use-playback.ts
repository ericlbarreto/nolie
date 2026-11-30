import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { replaySpeed } from "./model";

/**
 * The clock of the scene. `live` (t = Infinity): the lanes show what the server says now. `replay`: t runs from 0 to the total
 * of the recorded run (sped up when longer than 12 s), so "Rodar animação" plays it again. Reduced motion jumps to the end.
 */
export function usePlayback(total: number | null) {
  const reduce = useReducedMotion();
  const [t, setT] = useState<number>(Number.POSITIVE_INFINITY);
  const [playing, setPlaying] = useState(false);
  const raf = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = null;
    setPlaying(false);
    setT(Number.POSITIVE_INFINITY);
  }, []);

  const play = useCallback(() => {
    if (total === null || total <= 0 || reduce) return;
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    const speed = replaySpeed(total);
    const t0 = performance.now();
    setPlaying(true);
    setT(0);
    const tick = (now: number) => {
      const elapsed = (now - t0) * speed;
      if (elapsed >= total + 600) { stop(); return; }
      setT(elapsed);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, [total, reduce, stop]);

  useEffect(() => () => { if (raf.current !== null) cancelAnimationFrame(raf.current); }, []);

  return { t, playing, play, stop, canPlay: total !== null && total > 0 && !reduce };
}
