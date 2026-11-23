import { Link } from "react-router";
import { Status } from "../../components/brand";
import type { AgentSummary } from "./data";

/** Lilac card summarising the family agent: last message and open tasks. */
export function AgentCard({ data }: { data: AgentSummary }) {
  return (
    <section
      aria-labelledby="agente-titulo"
      className="flex flex-col gap-[14px] rounded-[14px] bg-paper p-5 md:gap-0 md:rounded-[16px] md:bg-[#F4F1FA] md:p-6"
    >
      <div className="flex flex-col gap-1 md:pb-4">
        <h2
          id="agente-titulo"
          className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]"
        >
          {data.title}
        </h2>
        <p className="text-sm leading-[22px] text-ink-muted">{data.summary}</p>
      </div>

      {data.lastMessage && (
        <Link
          to="/agente"
          className="flex flex-col gap-[2px] rounded-[10px] bg-white px-[14px] py-3 transition-shadow duration-200 hover:shadow-[0_0_0_1px_var(--color-rule)] md:px-4 md:py-[14px]"
        >
          <span className="text-xs leading-[18px] text-ink-muted">Último recado · {data.lastMessage.time}</span>
          <span className="text-[16px] leading-[22px] font-medium text-ink">{data.lastMessage.text}</span>
        </Link>
      )}

      <ul className="m-0 flex list-none flex-col p-0 md:pt-1 md:pb-1.5">
        {data.tasks.map((t, i) => (
          <li
            key={t.id}
            className={`flex justify-between gap-3 py-[10px] ${i > 0 ? "border-t border-rule md:border-[#E2DCEE]" : ""}`}
          >
            <span className="text-sm leading-[22px] text-ink md:leading-5">{t.label}</span>
            {t.owner ? (
              <span className="text-[14px] leading-[22px] font-medium text-ink md:leading-5">{t.owner}</span>
            ) : (
              <Status tone="pending" dotSize={6} className="text-[14px] leading-[22px] font-medium md:leading-5">
                Sem responsável
              </Status>
            )}
          </li>
        ))}
      </ul>

      <div className="flex gap-[10px] md:gap-2">
        <Link
          to="/agente"
          className="flex h-12 grow basis-0 items-center justify-center rounded-[10px] bg-ink text-sm leading-5 font-medium text-white transition-colors duration-200 hover:bg-primary-strong md:h-auto md:py-3"
        >
          Abrir agente
        </Link>
        <Link
          to="/agente"
          className="flex h-12 grow basis-0 items-center justify-center rounded-[10px] bg-white text-sm leading-5 font-medium text-ink transition-colors duration-200 hover:bg-primary-soft md:h-auto md:py-3"
        >
          Conversar
        </Link>
      </div>
    </section>
  );
}
