/**
 * Silence-based phrase cutting, ported from the lab watch (`api/voice/lab/watch.html`, mic/VAD part).
 * Pure: feed it one loudness reading per tick (about every 100 ms) and it says what to do with the recorder.
 */
export type SegmenterOptions = { endpointMs: number; maxSegMs: number; minSpeechMs: number; leadSilenceMs: number; floorMs: number; minThreshold: number };
export type SegmenterAction = "none" | "start" | "send" | "discard";

const DEFAULTS: SegmenterOptions = { endpointMs: 1400, maxSegMs: 30000, minSpeechMs: 350, leadSilenceMs: 8000, floorMs: 500, minThreshold: 0.004 };
// minThreshold: 0.01 in the lab watch was too high for an iPhone mic (speech measured around 0.002-0.008 RMS).
const TICK_MS = 100;

/** Quiet readings kept for the noise floor: the last 5 s without speech. */
const FLOOR_KEEP = 50;

export function createSegmenter(o: Partial<SegmenterOptions> = {}): { step(rms: number, nowMs: number): SegmenterAction; reset(): void; threshold(): number } {
  const c = { ...DEFAULTS, ...o };
  let began: number | undefined; // start of the current noise-floor measurement
  // The floor follows the quiet moments all along, not just the first 0.5 s: the browser's gain control changes
  // the mic level over time, and a floor frozen at the start ends up above (or far below) the person's voice.
  let floor: number[] = [];
  let segStart: number | undefined;
  let spoke = false;
  let speechMs = 0;
  let lastLoud = 0;

  const reset = (now: number) => { segStart = now; spoke = false; speechMs = 0; };
  const median = () => [...floor].sort((a, b) => a - b)[Math.floor(floor.length / 2)] || 0.005;
  const threshold = () => Math.max(c.minThreshold, median() * 3);
  const keepQuiet = (rms: number) => { floor.push(rms); if (floor.length > FLOOR_KEEP) floor.shift(); };

  return {
    /** Forgets the open phrase (pause/resume); the measured noise floor is kept. */
    reset() { segStart = undefined; spoke = false; speechMs = 0; lastLoud = 0; },
    /** The loudness that counts as speech right now (for the diagnostics line). */
    threshold,
    step(rms, now) {
      began ??= now;
      segStart ??= now;
      // Adaptive threshold: the background noise measured in the first 0.5 s (works with a quiet voice).
      if (now - began < c.floorMs) { keepQuiet(rms); return "none"; }
      const speaking = rms > threshold();
      if (!speaking) keepQuiet(rms);
      let out: SegmenterAction = "none";
      if (speaking) {
        if (!spoke) out = "start";
        spoke = true; speechMs += TICK_MS; lastLoud = now;
      } else if (spoke && now - lastLoud >= c.endpointMs) {
        const send = speechMs >= c.minSpeechMs;
        reset(now);
        return send ? "send" : "discard";
      } else if (!spoke && now - segStart >= c.leadSilenceMs) {
        reset(now);
        return "discard"; // only silence: nothing is sent
      }
      if (now - segStart >= c.maxSegMs) {
        const send = spoke && speechMs >= c.minSpeechMs;
        // 30 s "speaking" without a single pause is usually new background noise (a fan, a TV): measure again.
        if (spoke && now - lastLoud < c.endpointMs && speechMs >= c.maxSegMs - c.endpointMs) { floor = []; began = now; }
        reset(now);
        return send ? "send" : "discard";
      }
      return out;
    },
  };
}
