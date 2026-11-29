import { Link } from "react-router";
import type { Detail } from "./agent-steps";
import { recadoPath } from "./home-cards";

/**
 * "Já apareceu antes" on a health recado: the earlier recados (last 30 days) about the same symptom or body part,
 * as the server matched them (`related` on `GET /messages/:id`). It only restates dates and phrases.
 */

/** "terça, 25/11" in Brasília time. */
export function relatedDay(iso: string): string {
  const d = new Date(iso);
  const weekday = d.toLocaleDateString("pt-BR", { weekday: "long", timeZone: "America/Sao_Paulo" }).replace(/-feira$/, "");
  const day = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });
  return `${weekday}, ${day}`;
}

/** "3ª vez em 7 dias", only when it came up more than once in the week. */
export function relatedSummary(count7d: number | undefined): string | null {
  return count7d && count7d >= 2 ? `${count7d}ª vez em 7 dias` : null;
}

/** What the recados share, as the server extracted it ("joelho", "tontura"). */
export function relatedTopic(u: Detail["understood"] | undefined): string | null {
  return u?.symptom ?? u?.body_part ?? null;
}

const card = "flex min-w-0 flex-col gap-3 rounded-lg border border-rule bg-white p-5 md:p-7";

export function RelatedCard({ detail }: { detail: Detail | undefined }) {
  const related = detail?.related ?? [];
  if (related.length === 0) return null;
  const line = [relatedTopic(detail?.understood), relatedSummary(detail?.related_count_7d)].filter(Boolean).join(" · ");
  return (
    <section className={card} aria-labelledby="r-antes">
      <div className="flex flex-col gap-1">
        <h2 id="r-antes" className="text-[18px] leading-6 font-semibold tracking-[-0.01em] text-ink">Já apareceu antes</h2>
        {line && <p className="text-[14px] leading-5 text-ink-muted">{line}</p>}
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {related.map((m) => (
          <li key={m.id}>
            <Link to={recadoPath(m.id)} className="flex flex-col gap-0.5 rounded-[12px] bg-paper px-4 py-3 hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
              <span className="text-[14px] leading-5 font-semibold text-ink">{relatedDay(m.at)}</span>
              <span className="text-[14px] leading-5 text-ink-muted">“{m.quote}”</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
