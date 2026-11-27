import { barGeometry, chartSummary } from "./chart";
import type { ChartBlock } from "./data";

const W = 320;
const H = 96;

/** The agent's bar chart: plain SVG, no library. Labels are thinned out when there are many days. */
export function ChartBlockView({ block }: { block: ChartBlock }) {
  const { bars, max } = barGeometry(block.points, { width: W, height: H, gap: 4 });
  const every = bars.length > 14 ? Math.ceil(bars.length / 7) : 1;
  return (
    <figure className="flex flex-col gap-2 rounded-md bg-bg p-3">
      <figcaption className="text-sm leading-[18px] font-bold text-ink">{block.title}</figcaption>
      <svg role="img" aria-label={chartSummary(block)} viewBox={`0 0 ${W} ${H + 36}`} className="w-full">
        {bars.map((b, i) => (
          <g key={`${b.label}-${i}`}>
            <rect x={b.x} y={b.y + 16} width={b.width} height={b.height} rx={3} className="fill-primary-strong" />
            {b.value > 0 && (
              <text x={b.x + b.width / 2} y={b.y + 12} textAnchor="middle" className="fill-ink text-[11px] font-bold">
                {b.value}
              </text>
            )}
            {i % every === 0 && (
              <text x={b.x + b.width / 2} y={H + 30} textAnchor="middle" className="fill-ink-muted text-[10px]">
                {b.label}
              </text>
            )}
          </g>
        ))}
      </svg>
      <p className="text-xs leading-4 text-ink-muted">
        Maior dia: {max} {block.unit}
      </p>
    </figure>
  );
}
