/**
 * Pure pieces of continuous listening: the wristband keeps one PCM capture open, writes it into a ring buffer,
 * and the segmenter only marks where each phrase starts and ends. A finished phrase is sliced out and wrapped
 * as a WAV in memory. Nothing here touches the network or storage: audio is never persisted.
 */
export const PHRASE_RATE = 16_000;
/** Audio kept before the moment speech was detected, so the first syllable is not cut. */
export const PRE_ROLL_MS = 300;
/** How much audio the ring keeps: longer than the segmenter's 30 s max phrase plus the pre-roll. */
export const RING_SECONDS = 40;

/** A 16 kHz-style mono 16-bit WAV: 44-byte RIFF header followed by the little-endian samples. */
export function encodeWav(pcm: Int16Array, sampleRate: number): Uint8Array {
  const dataLen = pcm.length * 2;
  const out = new Uint8Array(44 + dataLen);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i); };
  tag(0, "RIFF");
  v.setUint32(4, 36 + dataLen, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, dataLen, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, pcm[i]!, true);
  return out;
}

export type Ring = {
  push(block: Int16Array): void;
  /** Absolute index of the next sample to be pushed (= samples pushed so far). */
  mark(): number;
  /** Absolute index of the oldest sample still retained. */
  oldest(): number;
  /** Samples [fromIdx, toIdx), clamped to what is retained. */
  slice(fromIdx: number, toIdx: number): Int16Array;
};

export function createRing(capacity: number): Ring {
  const buf = new Int16Array(capacity);
  let total = 0;
  const oldest = () => Math.max(0, total - capacity);
  return {
    push(block) {
      const b = block.length > capacity ? block.subarray(block.length - capacity) : block;
      total += block.length - b.length;
      const at = total % capacity;
      const first = Math.min(b.length, capacity - at);
      buf.set(b.subarray(0, first), at);
      if (first < b.length) buf.set(b.subarray(first), 0);
      total += b.length;
    },
    mark: () => total,
    oldest,
    slice(fromIdx, toIdx) {
      const from = Math.max(fromIdx, oldest());
      const to = Math.min(toIdx, total);
      if (to <= from) return new Int16Array(0);
      const out = new Int16Array(to - from);
      const a = from % capacity;
      const first = Math.min(out.length, capacity - a);
      out.set(buf.subarray(a, a + first));
      if (first < out.length) out.set(buf.subarray(0, out.length - first), first);
      return out;
    },
  };
}

/** Where a phrase begins in the ring: the speech start minus the pre-roll, never before the oldest sample. */
export function preRollStart(startIdx: number, oldest: number, rate: number, ms = PRE_ROLL_MS): number {
  return Math.max(oldest, startIdx - Math.round((ms * rate) / 1000));
}

/** Turns raw Float32 blocks into one RMS reading per `tickMs` of audio (the segmenter's ~100 ms ticks). */
export function createRmsTicker(rate: number, tickMs: number): { push(block: Float32Array): number[] } {
  const per = Math.max(1, Math.round((rate * tickMs) / 1000));
  let sum = 0;
  let n = 0;
  return {
    push(block) {
      const out: number[] = [];
      for (let i = 0; i < block.length; i++) {
        const x = block[i]!;
        sum += x * x;
        if (++n === per) { out.push(Math.sqrt(sum / n)); sum = 0; n = 0; }
      }
      return out;
    },
  };
}
