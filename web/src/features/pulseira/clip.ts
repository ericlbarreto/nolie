import type { ClipWriter, DeviceClient } from "./device";

/**
 * The 30 s fall clip. It reuses the page's one microphone stream (Task 4's `openMic`): an AudioWorklet
 * (`/pcm-worklet.js`, plain JS in `web/public/`) posts Float32 blocks at `ctx.sampleRate`, and they are
 * box-averaged down to 16 kHz 16-bit PCM here, then streamed through the device client.
 */
export const CLIP_MS = 30_000;
export const CLIP_RATE = 16_000;

const toInt16 = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);

/** One-shot downsample: output sample i is the mean of input [floor(i·r), floor((i+1)·r)), r = fromRate / toRate. */
export function downsample(input: Float32Array, fromRate: number, toRate = CLIP_RATE): Int16Array {
  const ds = createDownsampler(fromRate, toRate);
  return ds.push(input);
}

/** Streaming version of `downsample`: feeding it blocks gives exactly the samples of one call on the whole input. */
export function createDownsampler(fromRate: number, toRate = CLIP_RATE): { push(block: Float32Array): Int16Array } {
  const ratio = fromRate / toRate;
  let pending = new Float32Array(0);
  let base = 0; // global index of pending[0]
  let produced = 0; // output samples so far
  return {
    push(block) {
      const buf = new Float32Array(pending.length + block.length);
      buf.set(pending);
      buf.set(block, pending.length);
      const end = base + buf.length;
      const out: number[] = [];
      for (;;) {
        const from = Math.floor(produced * ratio);
        const to = Math.max(from + 1, Math.floor((produced + 1) * ratio));
        if (to > end) break;
        let sum = 0;
        for (let i = from; i < to; i++) sum += buf[i - base]!;
        out.push(toInt16(sum / (to - from)));
        produced++;
      }
      const keepFrom = Math.floor(produced * ratio);
      pending = buf.slice(keepFrom - base);
      base = keepFrom;
      return Int16Array.from(out);
    },
  };
}

const modules = new WeakMap<AudioContext, Promise<void>>();

/** Loads `/pcm-worklet.js` once per context (shared by the fall clip and continuous listening). Rejects without AudioWorklet. */
export function loadPcmWorklet(ctx: AudioContext): Promise<void> {
  if (!ctx.audioWorklet) return Promise.reject(new Error("no AudioWorklet"));
  let loaded = modules.get(ctx);
  if (!loaded) {
    loaded = ctx.audioWorklet.addModule("/pcm-worklet.js");
    loaded.catch(() => modules.delete(ctx));
    modules.set(ctx, loaded);
  }
  return loaded;
}

/**
 * Records `ms` of the open microphone into a clip tied to the fall (`incident_ref` = the fall_detected id).
 * `onRecorded` runs once, as soon as the recording stops (or could not start), so listening can resume
 * without waiting for the upload. Resolves when the clip ended (true if the server acked it).
 * The clip only starts with its first samples: a recording with no audio sends nothing.
 * Never throws: no worklet means no clip.
 */
export async function recordClip(o: {
  mic: { stream: MediaStream; ctx: AudioContext };
  device: DeviceClient;
  incidentRef: string;
  ms?: number;
  onRecorded?: () => void;
}): Promise<boolean> {
  const { ctx, stream } = o.mic;
  let src: MediaStreamAudioSourceNode | undefined;
  let node: AudioWorkletNode | undefined;
  let sink: GainNode | undefined;
  let recorded = false;
  const stopped = () => {
    if (recorded) return;
    recorded = true;
    try { src?.disconnect(); node?.disconnect(); sink?.disconnect(); } catch { /* already gone */ }
    o.onRecorded?.();
  };
  try {
    if (!ctx.audioWorklet) return false;
    await loadPcmWorklet(ctx);
    let clip: ClipWriter | undefined;
    const ds = createDownsampler(ctx.sampleRate);
    src = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, "pcm-tap");
    sink = ctx.createGain();
    sink.gain.value = 0; // the node must be pulled by the graph to run, but nothing is played
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const pcm = ds.push(e.data);
      if (pcm.length === 0) return;
      clip ??= o.device.startClip({ incident_ref: o.incidentRef });
      clip.write(pcm);
    };
    src.connect(node).connect(sink).connect(ctx.destination);
    await new Promise((r) => setTimeout(r, o.ms ?? CLIP_MS));
    node.port.onmessage = null;
    stopped();
    if (!clip) return false; // nothing recorded: no audio_start, no audio_end
    return await clip.end();
  } catch {
    modules.delete(ctx);
    return false;
  } finally {
    stopped();
  }
}
