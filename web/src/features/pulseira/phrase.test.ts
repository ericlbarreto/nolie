import { describe, expect, it } from "vitest";
import { PRE_ROLL_MS, createRing, createRmsTicker, encodeWav, preRollStart } from "./phrase";

const ascii = (b: Uint8Array, at: number) => String.fromCharCode(...b.slice(at, at + 4));
const seq = (from: number, n: number) => Int16Array.from({ length: n }, (_, i) => from + i);

describe("encodeWav", () => {
  it("writes a 44-byte RIFF/WAVE header for 16 kHz mono 16-bit", () => {
    const wav = encodeWav(Int16Array.from([1, -2, 300]), 16_000);
    const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(wav.length).toBe(44 + 6);
    expect(ascii(wav, 0)).toBe("RIFF");
    expect(v.getUint32(4, true)).toBe(36 + 6);
    expect(ascii(wav, 8)).toBe("WAVE");
    expect(ascii(wav, 12)).toBe("fmt ");
    expect(v.getUint32(16, true)).toBe(16); // fmt chunk size
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // channels
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint32(28, true)).toBe(32_000); // byte rate
    expect(v.getUint16(32, true)).toBe(2); // block align
    expect(v.getUint16(34, true)).toBe(16); // bits
    expect(ascii(wav, 36)).toBe("data");
    expect(v.getUint32(40, true)).toBe(6);
  });

  it("stores the samples little-endian after the header", () => {
    const wav = encodeWav(Int16Array.from([1, -2, 300]), 16_000);
    expect([...wav.slice(44)]).toEqual([0x01, 0x00, 0xfe, 0xff, 0x2c, 0x01]);
  });

  it("an empty phrase is a valid header with no data", () => {
    const wav = encodeWav(new Int16Array(0), 16_000);
    expect(wav.length).toBe(44);
    expect(new DataView(wav.buffer).getUint32(40, true)).toBe(0);
  });
});

describe("createRing", () => {
  it("mark is the absolute index of the next sample", () => {
    const r = createRing(10);
    expect(r.mark()).toBe(0);
    r.push(seq(0, 4));
    expect(r.mark()).toBe(4);
    r.push(seq(4, 30));
    expect(r.mark()).toBe(34);
    expect(r.oldest()).toBe(24);
  });

  it("slices within the buffer", () => {
    const r = createRing(10);
    r.push(seq(0, 8));
    expect([...r.slice(2, 6)]).toEqual([2, 3, 4, 5]);
  });

  it("slices across the wrap-around", () => {
    const r = createRing(10);
    r.push(seq(0, 7));
    r.push(seq(7, 7)); // indices 0..13, buffer holds 4..13 and wrapped
    expect([...r.slice(5, 13)]).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect([...r.slice(4, 14)]).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it("a from older than the retained window clamps to the oldest sample", () => {
    const r = createRing(10);
    r.push(seq(0, 25));
    expect([...r.slice(0, 18)]).toEqual([15, 16, 17]);
  });

  it("a to past the newest sample clamps to mark; an empty range is empty", () => {
    const r = createRing(10);
    r.push(seq(0, 5));
    expect([...r.slice(3, 99)]).toEqual([3, 4]);
    expect(r.slice(4, 4).length).toBe(0);
    expect(r.slice(4, 2).length).toBe(0);
  });

  it("a block bigger than the ring keeps only its tail", () => {
    const r = createRing(4);
    r.push(seq(0, 9));
    expect([...r.slice(0, 9)]).toEqual([5, 6, 7, 8]);
  });
});

describe("preRollStart", () => {
  it("starts the phrase 300 ms before the speech was heard", () => {
    expect(PRE_ROLL_MS).toBe(300);
    expect(preRollStart(16_000, 0, 16_000)).toBe(16_000 - 4_800);
  });

  it("never before the oldest retained sample", () => {
    expect(preRollStart(2_000, 0, 16_000)).toBe(0);
    expect(preRollStart(50_000, 47_000, 16_000)).toBe(47_000);
  });
});

describe("createRmsTicker", () => {
  it("gives one RMS per full tick of input, carrying the rest over", () => {
    const t = createRmsTicker(1000, 100); // 100 samples per tick
    expect(t.push(new Float32Array(60).fill(0.5))).toEqual([]);
    const out = t.push(new Float32Array(150).fill(0.5));
    expect(out).toHaveLength(2);
    for (const v of out) expect(v).toBeCloseTo(0.5, 6);
  });

  it("is the root of the mean square", () => {
    const t = createRmsTicker(1000, 100);
    const block = Float32Array.from({ length: 100 }, (_, i) => (i % 2 ? 0.3 : -0.3));
    expect(t.push(block)[0]).toBeCloseTo(0.3, 6);
  });
});
