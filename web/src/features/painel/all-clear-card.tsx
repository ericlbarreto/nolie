import { Link } from "react-router";
import { Status } from "../../components/brand";
import type { AllClearSummary } from "./data";

/** Calm lilac-paper card shown when there is no active alert. */
export function AllClearCard({ data }: { data: AllClearSummary }) {
  return (
    <section
      aria-label="Resumo do dia"
      className="flex flex-col gap-4 rounded-[16px] bg-paper px-5 py-6 md:flex-row md:items-start md:gap-10 md:px-[36px] md:py-8"
    >
      <div className="flex flex-col gap-2 md:grow md:basis-0 md:gap-[10px]">
        <Status
          tone="resolved"
          className="text-[14px] leading-5 font-medium md:text-sm [&>span:first-child]:size-2! md:[&>span:first-child]:size-[10px]!"
        >
          {data.status}
        </Status>
        <h2 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-ink md:text-3xl md:leading-[46px] md:tracking-tight">
          {data.title}
        </h2>
        <p className="text-[16px] leading-6 text-ink md:max-w-[760px] md:text-base md:leading-[27px]">{data.summary}</p>
        <p className="text-xs leading-[18px] text-ink-muted md:text-[14px] md:leading-5">{data.meta}</p>
      </div>
      <div className="flex shrink-0 flex-col gap-[10px] md:pt-[30px]">
        {data.phone && (
          <a
            href={`tel:${data.phone}`}
            className="flex h-[52px] items-center justify-center rounded-[10px] bg-ink text-[16px] leading-[22px] font-medium whitespace-pre text-white transition-colors duration-200 hover:bg-primary-strong md:h-auto md:rounded-md md:px-[22px] md:py-[14px] md:leading-5"
          >
            Ligar para o Seu José
          </a>
        )}
        <Link
          to="/agente"
          className="flex h-[52px] items-center justify-center rounded-[10px] border border-rule bg-white text-[16px] leading-[22px] font-medium whitespace-pre text-ink transition-colors duration-200 hover:bg-primary-soft md:h-auto md:rounded-md md:border-[#DEDBE3] md:px-[22px] md:py-[14px] md:leading-5"
        >
          Abrir agente
        </Link>
      </div>
    </section>
  );
}
