import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AudioStart } from "@nolie/shared";

export interface Clip {
  clip_id: string;
  device_id: string;
  incident_ref?: string;
  sample_rate: number;
  bits: 16;
  channels: 1;
  pre_ms: number;
  post_ms: number;
  received_at: string;
  pcm: Buffer;
}

/** Largest clip accepted: 4 MB is about 2 minutes of 16 kHz, 16-bit mono audio. */
export const MAX_CLIP_BYTES = 4 * 1024 * 1024;

/** How many clips stay in memory (all clips stay on disk when a folder is set). */
const MAX_IN_MEMORY = 50;

/** Same rule as the `clip_id` in the contract: it becomes a file name, so no slashes or dots. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function clipSeconds(clip: Pick<Clip, "pcm" | "sample_rate" | "channels" | "bits">): number {
  return clip.pcm.length / (clip.sample_rate * clip.channels * (clip.bits / 8));
}

type ClipMeta = Omit<Clip, "pcm">;

/**
 * Keeps the 30 s clip recorded after a fall (docs/24-api-contract-draft.md).
 * With a folder, each clip is also written to disk (`<id>.pcm` and `<id>.json`)
 * so it survives a server restart and the other areas (UI, voice) can fetch it.
 * Audio of a person is sensitive: the folder is git-ignored and needs a retention
 * policy and access control before any real use (docs/10-privacy-lgpd-security.md).
 */
export class ClipStore {
  private clips = new Map<string, Clip>();

  constructor(private readonly dir?: string) {
    if (dir) mkdirSync(dir, { recursive: true });
  }

  save(start: AudioStart, pcm: Buffer): Clip {
    const clip: Clip = {
      clip_id: start.clip_id,
      device_id: start.device_id,
      incident_ref: start.incident_ref,
      sample_rate: start.sample_rate,
      bits: start.bits,
      channels: start.channels,
      pre_ms: start.pre_ms,
      post_ms: start.post_ms,
      received_at: new Date().toISOString(),
      pcm,
    };

    if (this.dir) {
      const { pcm: _pcm, ...meta } = clip;
      writeFileSync(join(this.dir, `${clip.clip_id}.pcm`), pcm);
      writeFileSync(join(this.dir, `${clip.clip_id}.json`), JSON.stringify(meta, null, 2));
    }

    this.remember(clip);
    return clip;
  }

  get(clipId: string): Clip | undefined {
    if (!SAFE_ID.test(clipId)) return undefined;
    const cached = this.clips.get(clipId);
    if (cached) return cached;
    if (!this.dir) return undefined;

    const metaPath = join(this.dir, `${clipId}.json`);
    const pcmPath = join(this.dir, `${clipId}.pcm`);
    if (!existsSync(metaPath) || !existsSync(pcmPath)) return undefined;
    try {
      const meta = JSON.parse(readFileSync(metaPath, "utf8")) as ClipMeta;
      const clip: Clip = { ...meta, pcm: readFileSync(pcmPath) };
      this.remember(clip);
      return clip;
    } catch {
      return undefined;
    }
  }

  private remember(clip: Clip): void {
    this.clips.delete(clip.clip_id);
    this.clips.set(clip.clip_id, clip);
    while (this.clips.size > MAX_IN_MEMORY) {
      const oldest = this.clips.keys().next().value;
      if (oldest === undefined) break;
      this.clips.delete(oldest);
    }
  }
}

/** Wraps raw PCM in a 44-byte WAV header so a browser can play it. */
export function pcmToWav(clip: Pick<Clip, "pcm" | "sample_rate" | "channels" | "bits">): Buffer {
  const { pcm, sample_rate, channels, bits } = clip;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sample_rate, 24);
  header.writeUInt32LE(sample_rate * channels * (bits / 8), 28);
  header.writeUInt16LE(channels * (bits / 8), 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
