import { describe, expect, it } from "vitest";
import { chartBlock } from "../../src/agent/blocks.js";

describe("chartBlock", () => {
  it("builds a bar chart with whole, non-negative values", () => {
    const b = chartBlock({ title: "Dor por dia", unit: "vezes", points: [{ label: "21/11", value: 1.6 }, { label: "22/11", value: -3 }] });
    expect(b).toEqual({ type: "chart", kind: "bars", title: "Dor por dia", unit: "vezes", points: [{ label: "21/11", value: 2 }, { label: "22/11", value: 0 }] });
  });
  it("keeps the last 31 points and trims long text", () => {
    const points = Array.from({ length: 40 }, (_, i) => ({ label: `d${i}`.padEnd(20, "x"), value: i }));
    const b = chartBlock({ title: "t".repeat(200), unit: "u".repeat(50), points });
    expect(b.points).toHaveLength(31);
    expect(b.points[0]!.value).toBe(9);
    expect(b.points[0]!.label).toHaveLength(12);
    expect(b.title).toHaveLength(80);
    expect(b.unit).toHaveLength(20);
  });
});
