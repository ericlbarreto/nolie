import { Link } from "react-router";
import { Stagger, StaggerItem } from "../../components/motion";

export interface WeekNumber {
  id: string;
  value: number;
  label: string;
  tone: "ink" | "urgent" | "pending";
  cta: string;
  to: string;
  /** What is behind the number, most frequent first ("tontura · 3×"). The card shows the first three. */
  details: Array<{ id: string; text: string; count?: number; to?: string }>;
}

const SHOWN = 3;

const toneClass: Record<WeekNumber["tone"], string> = { ink: "text-ink", urgent: "text-urgent", pending: "text-pending" };

export function Sparkle({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M8 1.5c.4 3.2 1.3 4.1 4.5 4.5-3.2.4-4.1 1.3-4.5 4.5-.4-3.2-1.3-4.1-4.5-4.5 3.2-.4 4.1-1.3 4.5-4.5z" fill="currentColor" />
      <path d="M13 10.5c.2 1.3.6 1.7 1.9 1.9-1.3.2-1.7.6-1.9 1.9-.2-1.3-.6-1.7-1.9-1.9 1.3-.2 1.7-.6 1.9-1.9z" fill="var(--color-primary)" />
    </svg>
  );
}

/** "Esta semana": a few counts, each a doorway into the Agente. No verdicts, just the numbers. */
export function WeekNumbers({ items, range }: { items: WeekNumber[]; range: string }) {
  return (
    <section aria-labelledby="semana-titulo" className="flex flex-col gap-5">
      <div className="flex items-baseline gap-3">
        <h2 id="semana-titulo" className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]">
          Esta semana
        </h2>
        <span className="text-sm leading-5 text-ink-muted">{range}</span>
      </div>
      <Stagger gap={0.06} className="grid grid-cols-2 border-t border-rule md:grid-cols-4">
        {items.map((n, i) => (
          <StaggerItem key={n.id} className={`flex flex-col gap-1.5 border-rule py-6 ${i % 2 ? "border-l pl-5" : "pr-5"} md:border-l md:pl-6 ${i === 0 ? "md:border-l-0 md:pl-0" : ""}`}>
            <span className={`text-[56px] leading-[56px] font-medium tracking-[-0.04em] md:text-[80px] md:leading-[80px] ${toneClass[n.tone]}`}>{n.value}</span>
            <span className="text-sm leading-5 text-ink-muted">{n.label}</span>
            {n.details.length > 0 && (
              <ul className="m-0 mt-3 flex list-none flex-col gap-1.5 p-0">
                {n.details.slice(0, SHOWN).map((d) => {
                  const row = (
                    <>
                      <span className="min-w-0 truncate">{d.text}</span>
                      {d.count !== undefined && <span className="shrink-0 text-ink-muted tabular-nums">{d.count}×</span>}
                    </>
                  );
                  return (
                    <li key={d.id} className="text-sm leading-5 text-ink">
                      {d.to ? (
                        <Link to={d.to} className="flex items-baseline justify-between gap-3 rounded-sm hover:text-primary-strong">
                          {row}
                        </Link>
                      ) : (
                        <span className="flex items-baseline justify-between gap-3">{row}</span>
                      )}
                    </li>
                  );
                })}
                {n.details.length > SHOWN && <li className="text-[13px] leading-4 text-ink-muted">e mais {n.details.length - SHOWN}</li>}
              </ul>
            )}
            <Link to={n.to} className="group mt-2.5 flex w-fit items-center gap-1.5 text-sm leading-5 font-medium text-primary-strong">
              <span className="transition-transform duration-300 group-hover:rotate-90">
                <Sparkle />
              </span>
              <span className="underline-offset-4 group-hover:underline">{n.cta}</span>
            </Link>
          </StaggerItem>
        ))}
      </Stagger>
    </section>
  );
}
