import { describe, expect, it } from "vitest";
import { createSegmenter } from "./vad";

/** Runs readings 100 ms apart from t = 0 and returns every non-"none" action with its time. */
function run(readings: number[]) {
  const seg = createSegmenter();
  const out: { t: number; a: string }[] = [];
  readings.forEach((r, i) => { const a = seg.step(r, i * 100); if (a !== "none" && a !== "start") out.push({ t: i * 100, a }); });
  return out;
}
const rep = (v: number, n: number) => Array<number>(n).fill(v);

describe("createSegmenter", () => {
  it("sends 1400 ms after the last loud tick", () => {
    const out = run([...rep(0.001, 5), ...rep(0.05, 10), ...rep(0.001, 20)]);
    expect(out).toEqual([{ t: 1400 + 1400, a: "send" }]); // last loud tick at 1400 ms
  });
  it("discards speech shorter than 350 ms", () => {
    const out = run([...rep(0.001, 5), ...rep(0.05, 3), ...rep(0.001, 20)]);
    expect(out.map((x) => x.a)).toEqual(["discard"]);
  });
  it("discards 8000 ms of silence", () => {
    expect(run(rep(0.001, 82)).map((x) => x.a)).toEqual(["discard"]);
  });
  it("cuts at 30000 ms of continuous speech", () => {
    const out = run([...rep(0.001, 5), ...rep(0.05, 300)]);
    expect(out).toEqual([{ t: 30000, a: "send" }]);
  });
  it("reports start on the first loud tick", () => {
    const seg = createSegmenter();
    const acts = [...rep(0.001, 5), 0.05].map((r, i) => seg.step(r, i * 100));
    expect(acts[5]).toBe("start");
  });
});

describe("createSegmenter.reset", () => {
  it("forgets a phrase in progress so resume starts fresh", () => {
    const seg = createSegmenter();
    for (let i = 0; i < 5; i++) seg.step(0.001, i * 100);
    for (let i = 5; i < 15; i++) seg.step(0.05, i * 100);
    seg.reset();
    const acts = [];
    for (let i = 0; i < 30; i++) acts.push(seg.step(0.001, 10000 + i * 100));
    expect(acts).not.toContain("send");
    expect(acts).not.toContain("discard");
  });
  it("segments a new phrase normally after reset", () => {
    const seg = createSegmenter();
    for (let i = 0; i < 5; i++) seg.step(0.001, i * 100);
    seg.reset();
    const acts: string[] = [];
    for (let i = 0; i < 10; i++) acts.push(seg.step(0.05, 5000 + i * 100));
    for (let i = 0; i < 20; i++) acts.push(seg.step(0.001, 6000 + i * 100));
    expect(acts.filter((a) => a === "send")).toHaveLength(1);
  });
});

describe("createSegmenter on a quiet phone mic", () => {
  it("sends a phrase spoken at about 0.006 RMS over a 0.0008 noise floor (iPhone level)", () => {
    const seg = createSegmenter();
    const out: string[] = [];
    let t = 0;
    const feed = (rms: number, ms: number) => { for (let end = t + ms; t < end; t += 100) out.push(seg.step(rms, t)); };
    feed(0.0008, 600); // noise floor
    feed(0.006, 1000); // speech
    feed(0.0008, 1600); // end of phrase
    expect(out).toContain("send");
  });
});

describe("createSegmenter when the mic level changes", () => {
  const feeder = () => {
    const seg = createSegmenter();
    const out: string[] = [];
    let t = 0;
    const feed = (rms: number, ms: number) => { for (let end = t + ms; t < end; t += 100) out.push(seg.step(rms, t)); };
    return { seg, out, feed };
  };

  it("still cuts phrases after the gain drops (the browser's gain control turned the mic down)", () => {
    const { out, feed } = feeder();
    feed(0.004, 600); // loud room at the start: floor 0.004, speech must pass 0.012
    feed(0.03, 1000);
    feed(0.004, 1600);
    expect(out.filter((a) => a === "send")).toHaveLength(1);
    feed(0.0008, 6000); // the gain went down: the background now reads 0.0008
    feed(0.006, 1000); // the same voice, quieter now: below the old 0.012
    feed(0.0008, 1600);
    expect(out.filter((a) => a === "send")).toHaveLength(2);
  });

  it("measures again after 30 s of nonstop 'speech' (a fan turned on), then cuts phrases over it", () => {
    const { out, feed } = feeder();
    feed(0.001, 600);
    feed(0.01, 30000); // the fan
    feed(0.01, 1000); // new floor: the fan
    feed(0.05, 1000); // speech over the fan
    feed(0.01, 1600);
    expect(out.filter((a) => a === "send")).toHaveLength(2); // the 30 s of fan, then the phrase
  });
});
