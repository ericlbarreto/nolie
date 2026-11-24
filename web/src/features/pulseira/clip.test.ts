import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDownsampler, downsample, recordClip } from "./clip";
import type { DeviceClient } from "./device";

const filled = (n: number, v: number) => new Float32Array(n).fill(v);

describe("downsample", () => {
  it("1 s at 48 000 Hz of 0.5 → 16000 samples of 16383–16384", () => {
    const out = downsample(filled(48_000, 0.5), 48_000);
    expect(out).toBeInstanceOf(Int16Array);
    expect(out.length).toBe(16_000);
    for (const v of out) {
      expect(v).toBeGreaterThanOrEqual(16383);
      expect(v).toBeLessThanOrEqual(16384);
    }
  });

  it("1 s at 44 100 Hz → 16000 samples", () => {
    const out = downsample(filled(44_100, 0.5), 44_100);
    expect(out.length).toBe(16_000);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(16383);
    expect(Math.max(...out)).toBeLessThanOrEqual(16384);
  });

  it("clamps: 2.0 → 32767 and -2.0 → -32767", () => {
    expect(Array.from(downsample(filled(480, 2.0), 48_000))).toEqual(new Array(160).fill(32767));
    expect(Array.from(downsample(filled(480, -2.0), 48_000))).toEqual(new Array(160).fill(-32767));
  });

  it("averages each box", () => {
    expect(Array.from(downsample(new Float32Array([0, 1, 0.5, 0.5, 0, 0]), 48_000))).toEqual([16384, 5461]);
  });
});

describe("createDownsampler", () => {
  it("128-sample worklet blocks at 44 100 Hz give the same samples as one call", () => {
    const input = new Float32Array(44_100).map((_, i) => Math.sin(i / 20) * 0.8);
    const whole = downsample(input, 44_100);
    const ds = createDownsampler(44_100);
    const parts: number[] = [];
    for (let i = 0; i < input.length; i += 128) parts.push(...ds.push(input.subarray(i, i + 128)));
    expect(parts.length).toBe(whole.length);
    expect(parts).toEqual(Array.from(whole));
  });
});

describe("recordClip", () => {
  type Port = { onmessage: ((e: { data: Float32Array }) => void) | null };
  let port: Port;

  function fakes() {
    port = { onmessage: null };
    const node = { port, connect: (n: unknown) => n, disconnect: () => {} };
    vi.stubGlobal("AudioWorkletNode", function () { return node; });
    const chain = { connect: (n: unknown) => n, disconnect: () => {} };
    const ctx = {
      sampleRate: 16_000,
      destination: {},
      audioWorklet: { addModule: () => Promise.resolve() },
      createMediaStreamSource: () => chain,
      createGain: () => ({ ...chain, gain: { value: 1 } }),
    } as unknown as AudioContext;
    const writes: Int16Array[] = [];
    const end = vi.fn(() => Promise.resolve(true));
    const startClip = vi.fn(() => ({ clipId: "c1", write: (p: Int16Array) => writes.push(p), end }));
    const device = { startClip } as unknown as DeviceClient;
    return { mic: { stream: {} as MediaStream, ctx }, device, startClip, end, writes };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("a recording with no audio sends nothing", async () => {
    const f = fakes();
    const onRecorded = vi.fn();
    const done = recordClip({ mic: f.mic, device: f.device, incidentRef: "e1", ms: 1000, onRecorded });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(done).resolves.toBe(false);
    expect(f.startClip).not.toHaveBeenCalled();
    expect(onRecorded).toHaveBeenCalledTimes(1);
  });

  it("onRecorded runs when the recording stops, before the server acks the clip", async () => {
    const f = fakes();
    let ack!: (v: boolean) => void;
    f.end.mockImplementation(() => new Promise<boolean>((r) => (ack = r)));
    const onRecorded = vi.fn();
    const done = recordClip({ mic: f.mic, device: f.device, incidentRef: "e1", ms: 1000, onRecorded });
    await vi.advanceTimersByTimeAsync(0);
    port.onmessage!({ data: new Float32Array(160).fill(0.5) });
    expect(f.startClip).toHaveBeenCalledWith({ incident_ref: "e1" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(onRecorded).toHaveBeenCalledTimes(1);
    expect(f.end).toHaveBeenCalledTimes(1);
    ack(true);
    await expect(done).resolves.toBe(true);
    expect(onRecorded).toHaveBeenCalledTimes(1);
  });
});
