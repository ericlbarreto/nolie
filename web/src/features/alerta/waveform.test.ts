import { describe, expect, it } from "vitest";
import { barHeight, barLevels, envelope, isVoiced } from "./waveform";

/** 1 s of a constant hiss with a loud stretch from 0.4 s to 0.6 s. */
function clip(): Float32Array {
  const rate = 8000;
  const s = new Float32Array(rate);
  for (let i = 0; i < rate; i++) {
    const hiss = 0.02 * Math.sin(i * 1.7);
    const voice = i >= 0.4 * rate && i < 0.6 * rate ? 0.6 * Math.sin(i * 0.3) : 0;
    s[i] = hiss + voice;
  }
  return s;
}

describe("waveform from the real audio", () => {
  it("the loud stretch becomes tall coloured bars, the hiss stays low", () => {
    const levels = barLevels(envelope(clip(), 500), 50);
    expect(levels).toHaveLength(50);
    const loud = levels.slice(21, 29);
    const quiet = [...levels.slice(0, 18), ...levels.slice(32)];
    expect(Math.min(...loud)).toBeGreaterThan(0.8);
    expect(Math.max(...quiet)).toBeLessThan(0.2);
    expect(loud.every(isVoiced)).toBe(true);
    expect(quiet.some(isVoiced)).toBe(false);
  });
  it("silence and empty input never break", () => {
    expect(barLevels(envelope(new Float32Array(1000), 100), 20).every((v) => v === 0)).toBe(true);
    expect(barLevels([], 10)).toEqual([]);
    expect(envelope(new Float32Array(0), 10)).toEqual([]);
  });
  it("heights stay inside the row", () => {
    expect(barHeight(0)).toBe(4);
    expect(barHeight(1)).toBe(28);
  });
});
