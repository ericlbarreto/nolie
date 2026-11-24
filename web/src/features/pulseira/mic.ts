/** One microphone stream and audio context for the whole page; the tracks are never stopped by the listening code. */
export async function openMic(): Promise<{ stream: MediaStream; ctx: AudioContext }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const Ctx: typeof AudioContext = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  return { stream, ctx };
}

/** "denied" when the person (or the browser) blocked the microphone; "unavailable" for anything else (no device, busy, no HTTPS). */
export function micErrorState(e: unknown): "denied" | "unavailable" {
  const name = (e as { name?: string } | null)?.name;
  return name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError" ? "denied" : "unavailable";
}
