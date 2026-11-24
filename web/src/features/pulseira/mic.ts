/**
 * Creates and resumes the page's one AudioContext. Call it synchronously inside the tap: iOS Safari keeps a
 * context created after an await (outside the gesture) suspended, and the analyser then reads only silence.
 */
export function createAudioContext(): AudioContext {
  const Ctx: typeof AudioContext = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}

/** One microphone stream and audio context for the whole page; the tracks are never stopped by the listening code. */
export async function openMic(ctx: AudioContext = createAudioContext()): Promise<{ stream: MediaStream; ctx: AudioContext }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    // Gain control on: with it off an iPhone delivers speech too quiet for the phrase cutter.
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
  });
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  return { stream, ctx };
}

/** "denied" when the person (or the browser) blocked the microphone; "unavailable" for anything else (no device, busy, no HTTPS). */
export function micErrorState(e: unknown): "denied" | "unavailable" {
  const name = (e as { name?: string } | null)?.name;
  return name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError" ? "denied" : "unavailable";
}
