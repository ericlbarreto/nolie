import { describe, expect, it } from "vitest";
import { createFallDetector, motionErrorState, type FallOutput } from "./motion";

const DT = 1000 / 60;

/** Feeds `ms` of samples at 60 Hz starting at `t0`; returns outputs and the next time. */
function run(
  det: ReturnType<typeof createFallDetector>,
  t0: number,
  ms: number,
  g: (t: number) => number,
  gyroDps: number | null = 0,
) {
  const out: { t: number; o: FallOutput }[] = [];
  let t = t0;
  for (; t < t0 + ms; t += DT) {
    const o = det.push({ t, g: g(t), gyroDps });
    if (o) out.push({ t, o });
  }
  return { out, t };
}

describe("phone fall detector (phone-v1)", () => {
  it("a strong impact is detected, then a calm trace is checked calm", () => {
    const det = createFallDetector();
    const a = run(det, 0, 1000, () => 1);
    const hit = det.push({ t: a.t, g: 8.0, gyroDps: 0 });
    expect(hit).toMatchObject({ kind: "detected", trigger: "strong", impact_g: 8.0 });
    const b = run(det, a.t + DT, 3500, () => 1);
    expect(b.out).toHaveLength(1);
    expect(b.out[0]?.o).toMatchObject({ kind: "checked", calm: true, gyro_median_dps: 0 });
    expect(Math.abs(b.out[0]!.t - (a.t + 3000))).toBeLessThan(100);
  });

  it("free fall then a medium impact is detected as free_fall_impact", () => {
    const det = createFallDetector();
    const a = run(det, 0, 1000, () => 1);
    const b = run(det, a.t, 200, () => 0.3);
    const hit = det.push({ t: b.t, g: 5.5, gyroDps: 0 });
    expect(hit).toMatchObject({ kind: "detected", trigger: "free_fall_impact" });
    expect((hit as Extract<FallOutput, { kind: "detected" }>).free_fall_ms).toBeGreaterThanOrEqual(150);
  });

  it("6.9 g with no free fall does nothing", () => {
    const det = createFallDetector();
    const a = run(det, 0, 1000, () => 1);
    expect(det.push({ t: a.t, g: 6.9, gyroDps: 0 })).toBeUndefined();
  });

  it("walking does nothing", () => {
    const det = createFallDetector();
    const r = run(det, 0, 10000, (t) => 1 + 0.8 * Math.sin(2 * Math.PI * 2 * (t / 1000)));
    expect(r.out).toHaveLength(0);
  });

  it("vigorous movement after the impact is not calm", () => {
    const det = createFallDetector();
    const a = run(det, 0, 500, () => 1);
    det.push({ t: a.t, g: 8, gyroDps: 0 });
    const b = run(det, a.t + DT, 3500, (t) => (Math.floor(t / DT) % 2 ? 1.4 : 0.6));
    expect(b.out[0]?.o).toMatchObject({ kind: "checked", calm: false });
    expect((b.out[0]?.o as { mad_g: number }).mad_g).toBeGreaterThanOrEqual(0.3);
  });

  it("a high gyro median is not calm; no gyroscope reports 0", () => {
    const det = createFallDetector();
    det.push({ t: 0, g: 8, gyroDps: 400 });
    const b = run(det, DT, 3500, () => 1, 400);
    expect(b.out[0]?.o).toMatchObject({ kind: "checked", calm: false, gyro_median_dps: 400 });
    const det2 = createFallDetector();
    det2.push({ t: 0, g: 8, gyroDps: null });
    const c = run(det2, DT, 3500, () => 1, null);
    expect(c.out[0]?.o).toMatchObject({ kind: "checked", calm: true, gyro_median_dps: 0 });
  });

  it("a second impact within 5 s of the first does nothing", () => {
    const det = createFallDetector();
    expect(det.push({ t: 0, g: 8, gyroDps: 0 })).toMatchObject({ kind: "detected" });
    const b = run(det, DT, 3500, () => 1);
    expect(b.out).toHaveLength(1); // only the check
    expect(det.push({ t: 4000, g: 8, gyroDps: 0 })).toBeUndefined();
    expect(det.push({ t: 5100, g: 8, gyroDps: 0 })).toMatchObject({ kind: "detected" });
  });
});

describe("motionErrorState", () => {
  it("maps errors to a state", () => {
    expect(motionErrorState(new DOMException("no", "NotAllowedError"))).toBe("denied");
    expect(motionErrorState(new Error("x"))).toBe("unsupported");
  });
});
