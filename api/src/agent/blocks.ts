export interface ChartPoint {
  label: string;
  value: number;
}

/** What an agent reply can carry besides its paragraphs: a bar chart, or a proposed action waiting for the caregiver to confirm. */
export type Block =
  | { type: "chart"; kind: "bars"; title: string; unit: string; points: ChartPoint[] }
  | { type: "confirm"; proposal_id: string; label: string; kind?: "create_task" | "claim_task" | "task_done" };

export const MAX_CHART_POINTS = 31;

export function chartBlock(o: { title: string; unit: string; points: ChartPoint[] }): Extract<Block, { type: "chart" }> {
  return {
    type: "chart",
    kind: "bars",
    title: o.title.slice(0, 80),
    unit: o.unit.slice(0, 20),
    points: o.points.slice(-MAX_CHART_POINTS).map((p) => ({ label: p.label.slice(0, 12), value: Math.max(0, Math.round(p.value)) })),
  };
}
