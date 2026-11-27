import { Link } from "react-router";
import { Status } from "../../components/brand";
import type { WeeklyInsights } from "./data";
import { CountUp } from "./motion-utils";

/** Outlined card with the week's headline number and two follow-ups. */
export function InsightsCard({ data }: { data: WeeklyInsights }) {
  return (
    <section
      aria-labelledby="insights-titulo"
      className="flex flex-col gap-3 rounded-[14px] border border-rule p-5 md:gap-0 md:rounded-[16px] md:p-6"
    >
      <div className="flex items-baseline justify-between">
        <h2
          id="insights-titulo"
          className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]"
        >
          {data.title}
        </h2>
        <Link
          to="/agente#insights"
          className="text-[14px] leading-5 font-medium text-primary-strong underline-offset-4 hover:underline md:text-[#6A3FC1]"
        >
          Ver todos
        </Link>
      </div>

      <div className="flex flex-col gap-1 md:gap-0">
        <div className="md:pt-[18px]">
          <p className="text-[36px] leading-10 font-semibold tracking-[-0.02em] text-ink tabular-nums md:text-3xl md:leading-[44px] md:tracking-tight">
            <CountUp to={data.highlight.value} suffix={data.highlight.suffix} />
          </p>
        </div>
        <p className="text-sm leading-[22px] text-ink">{data.highlight.text}</p>
      </div>

      <ul className="m-0 flex list-none flex-col p-0 md:mt-[14px]">
        {data.rows.map((r, i) => (
          <li
            key={r.id}
            className={`flex items-center justify-between gap-3 border-t border-rule py-[10px] ${i === 0 ? "md:pt-[14px]" : ""} ${
              i === data.rows.length - 1 ? "md:pb-0" : ""
            }`}
          >
            {/* One line per row, like the agent card: long labels end in "…" (full text on hover). */}
            <span title={r.label} className="min-w-0 truncate text-sm leading-[22px] text-ink md:leading-5">{r.label}</span>
            <Status tone={r.status.tone} dotSize={6} className="shrink-0 whitespace-nowrap text-[14px] leading-[22px] font-medium md:leading-5">
              {r.status.label}
            </Status>
          </li>
        ))}
      </ul>
    </section>
  );
}
