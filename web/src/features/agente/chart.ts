import type { ChartBlock } from "./data";

export interface Bar { x: number; y: number; width: number; height: number; label: string; value: number }

/** Bars scaled to the largest value; zero sits on the baseline. Pure, so it is tested without a DOM. */
export function barGeometry(points: ChartBlock["points"], size: { width: number; height: number; gap?: number }): { bars: Bar[]; max: number } {
  const gap = size.gap ?? 4;
  const max = Math.max(1, ...points.map((p) => p.value));
  if (!points.length) return { bars: [], max };
  const width = (size.width - gap * (points.length - 1)) / points.length;
  return {
    max,
    bars: points.map((p, i) => {
      const height = (p.value / max) * size.height;
      return { x: i * (width + gap), y: size.height - height, width, height, label: p.label, value: p.value };
    }),
  };
}

/** What a screen reader says for the chart. */
export const chartSummary = (b: ChartBlock): string => `${b.title}: ${b.points.map((p) => `${p.label} ${p.value}`).join(", ")}`;
