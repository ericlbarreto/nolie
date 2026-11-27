import { describe, expect, it } from "vitest";
import { barGeometry, chartSummary } from "./chart";

describe("barGeometry", () => {
  it("scales the bars to the largest value and puts zero on the baseline", () => {
    const { bars, max } = barGeometry([{ label: "21/11", value: 1 }, { label: "22/11", value: 2 }, { label: "23/11", value: 0 }], { width: 100, height: 80, gap: 10 });
    expect(max).toBe(2);
    expect(bars.map((b) => b.height)).toEqual([40, 80, 0]);
    expect(bars.map((b) => b.y)).toEqual([40, 0, 80]);
    expect(bars[0]!.width).toBeCloseTo(26.67, 1);
    expect(bars[1]!.x).toBeCloseTo(36.67, 1);
  });
  it("has no bars and max 1 for no points", () => {
    expect(barGeometry([], { width: 100, height: 80 })).toEqual({ bars: [], max: 1 });
  });
});

describe("chartSummary", () => {
  it("reads the chart out for a screen reader", () => {
    expect(chartSummary({ type: "chart", kind: "bars", title: "Dor por dia", unit: "vezes", points: [{ label: "21/11", value: 1 }, { label: "22/11", value: 2 }] })).toBe("Dor por dia: 21/11 1, 22/11 2");
  });
});
