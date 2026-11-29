import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/** The folder of one device's clips: its id when that is a safe file name, a hash of it otherwise. */
function deviceFolder(deviceId: string): string {
  return SAFE_ID.test(deviceId) ? deviceId : `h_${createHash("sha256").update(deviceId).digest("hex").slice(0, 32)}`;
}

/**
 * Keeps the 30 s clip recorded after a fall (docs/24-api-contract-draft.md).
 * A clip is known by its device and its `clip_id` (the wristband chooses the id, so two wristbands may pick the
 * same one; neither may overwrite the other's audio). With a folder, each clip is also written to disk
 * (`<device>/<id>.pcm` and `<device>/<id>.json`) so it survives a server restart; clips saved by an older
 * version (`<id>.pcm` at the top of the folder) are still read.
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

    if (this.dir && SAFE_ID.test(clip.clip_id)) {
      const { pcm: _pcm, ...meta } = clip;
      const folder = join(this.dir, deviceFolder(clip.device_id));
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `${clip.clip_id}.pcm`), pcm);
      writeFileSync(join(folder, `${clip.clip_id}.json`), JSON.stringify(meta, null, 2));
    }

    this.remember(clip);
    return clip;
  }

  /**
   * One device's clip. Without a device: the newest clip with that id, whoever recorded it (the open mode,
   * where any dashboard may play any clip; evaluator mode always passes the device).
   */
  get(clipId: string, deviceId?: string): Clip | undefined {
    if (!SAFE_ID.test(clipId)) return undefined;
    if (deviceId === undefined) return this.find(clipId).sort((a, b) => b.received_at.localeCompare(a.received_at))[0];
    const cached = this.clips.get(key(deviceId, clipId));
    if (cached) return cached;
    if (!this.dir) return undefined;
    const clip = this.read(join(this.dir, deviceFolder(deviceId)), clipId) ?? this.read(this.dir, clipId);
    if (!clip || clip.device_id !== deviceId) return undefined;
    this.remember(clip);
    return clip;
  }

  /** Every clip with this id, of any device (in memory and on disk). */
  find(clipId: string): Clip[] {
    if (!SAFE_ID.test(clipId)) return [];
    const found = new Map<string, Clip>();
    for (const clip of this.clips.values()) if (clip.clip_id === clipId) found.set(key(clip.device_id, clipId), clip);
    if (this.dir) {
      const folders = [this.dir, ...readdirSync(this.dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(this.dir!, e.name))];
      for (const folder of folders) {
        if (!existsSync(join(folder, `${clipId}.json`))) continue;
        const clip = this.read(folder, clipId);
        if (clip && !found.has(key(clip.device_id, clipId))) found.set(key(clip.device_id, clipId), clip);
      }
    }
    return [...found.values()];
  }

  /**
   * Erases every clip of one device, on disk (its folder) and in memory: a retired evaluator's fall audio. Clips
   * saved by an older version at the top of the folder are not looked at (no demo wristband ever wrote there).
   */
  deleteDevice(deviceId: string): void {
    for (const [k, clip] of this.clips) if (clip.device_id === deviceId) this.clips.delete(k);
    if (this.dir) rmSync(join(this.dir, deviceFolder(deviceId)), { recursive: true, force: true });
  }

  private read(folder: string, clipId: string): Clip | undefined {
    const metaPath = join(folder, `${clipId}.json`);
    const pcmPath = join(folder, `${clipId}.pcm`);
    if (!existsSync(metaPath) || !existsSync(pcmPath)) return undefined;
    try {
      const meta = JSON.parse(readFileSync(metaPath, "utf8")) as ClipMeta;
      return { ...meta, pcm: readFileSync(pcmPath) };
    } catch {
      return undefined;
    }
  }

  private remember(clip: Clip): void {
    const k = key(clip.device_id, clip.clip_id);
    this.clips.delete(k);
    this.clips.set(k, clip);
    while (this.clips.size > MAX_IN_MEMORY) {
      const oldest = this.clips.keys().next().value;
      if (oldest === undefined) break;
      this.clips.delete(oldest);
    }
  }
}

const key = (deviceId: string, clipId: string) => `${deviceId}:${clipId}`;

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
