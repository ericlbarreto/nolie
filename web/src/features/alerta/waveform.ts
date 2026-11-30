/**
 * The bars of the clip player from the real audio: the loudness (RMS) of each slice of the recording.
 * The wristband's microphone has a constant hiss, so the quietest part of the clip is taken as the floor and only what
 * rises above it shows as a tall bar: speech and the fall stand out, the room does not.
 */

/** Loudness of `parts` equal slices of `samples` (RMS). */
export function envelope(samples: Float32Array, parts: number): number[] {
  const out: number[] = [];
  if (parts <= 0 || samples.length === 0) return out;
  const size = samples.length / parts;
  for (let p = 0; p < parts; p++) {
    const start = Math.floor(p * size);
    const end = Math.max(start + 1, Math.floor((p + 1) * size));
    let sum = 0;
    for (let i = start; i < end && i < samples.length; i++) sum += samples[i]! * samples[i]!;
    out.push(Math.sqrt(sum / (end - start)));
  }
  return out;
}

/** `count` bar levels from 0 to 1, from a fine envelope: each bar is the loudest slice it covers, above the floor. */
export function barLevels(env: number[], count: number): number[] {
  if (count <= 0 || env.length === 0) return [];
  const sorted = [...env].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.2)] ?? 0; // the quiet 20%: the microphone's own noise
  const top = sorted[Math.floor(sorted.length * 0.98)] ?? sorted.at(-1) ?? 0; // ignore a single click
  const range = Math.max(top - floor, 1e-4);
  const out: number[] = [];
  for (let b = 0; b < count; b++) {
    const start = Math.floor((b * env.length) / count);
    const end = Math.max(start + 1, Math.floor(((b + 1) * env.length) / count));
    let peak = 0;
    for (let i = start; i < end; i++) peak = Math.max(peak, env[i] ?? 0);
    const v = Math.min(1, Math.max(0, (peak - floor) / range));
    out.push(Math.sqrt(v)); // perceived loudness: quiet speech still shows
  }
  return out;
}

/** Bar height in px (4 to 28) and whether it counts as sound (coloured), from a level 0..1. */
export const barHeight = (level: number) => Math.round(4 + level * 24);
export const isVoiced = (level: number) => level >= 0.3;
