import { motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { CategoryChip } from "./category";
import type { Recado, Task } from "./data";
import { personById, taskStatus, useAgente } from "./state";

export type RecadosView = "hoje" | "semana";

export function ViewToggle({ view, onView }: { view: RecadosView; onView: (v: RecadosView) => void }) {
  const opts: { id: RecadosView; label: string }[] = [
    { id: "hoje", label: "Hoje" },
    { id: "semana", label: "Semana" },
  ];
  return (
    <div role="tablist" aria-label="Período dos recados" className="flex gap-1 rounded-full bg-[#F2F1F4] p-1">
      {opts.map((o) => {
        const active = view === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onView(o.id)}
            className={`relative cursor-pointer rounded-full px-[14px] py-[7px] text-[14px] leading-[18px] font-medium transition-colors duration-200 ${
              active ? "text-ink" : "text-ink-muted hover:text-ink"
            }`}
          >
            {active && (
              <motion.span
                layoutId="recados-toggle"
                className="absolute inset-0 rounded-full bg-white"
                transition={{ duration: 0.35, ease: easeOutSoft }}
              />
            )}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Links that prove what the agent did: the event in Google Agenda, the Nolie agenda file, the cheapest offer found. */
export function Proof({ proof }: { proof: NonNullable<Recado["proof"]> }) {
  const link = "font-medium text-ink underline underline-offset-4 [overflow-wrap:anywhere]";
  const cheapest = proof.prices ? [...proof.prices.offers].sort((a, b) => a.price.localeCompare(b.price, "pt-BR", { numeric: true }))[0] : undefined;
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs leading-[18px] [overflow-wrap:anywhere] text-ink-muted" data-testid="proof">
      {proof.googleLink && <a className={link} href={proof.googleLink} target="_blank" rel="noreferrer">Ver o evento no Google Agenda ↗</a>}
      {proof.agendaIcs && <a className={link} href={proof.agendaIcs}>Baixar o evento (.ics)</a>}
      {proof.prices && cheapest && (
        <span>
          {proof.prices.source === "web" ? "Preços na web" : "Preços de exemplo"}: {proof.prices.offers.length} {proof.prices.offers.length === 1 ? "oferta" : "ofertas"}, a mais barata {cheapest.price} ({cheapest.store}). Detalhes em “Precisa de alguém”.
        </span>
      )}
    </p>
  );
}

export function recadoStatus(r: Recado, tasks: Task[]): { text: string; tone: "ink" | "pending" | "resolved" } {
  const task = r.taskId ? tasks.find((t) => t.id === r.taskId) : undefined;
  if (!task) return { text: r.status ?? "", tone: "ink" };
  if (task.done) return { text: `Feito por ${personById(task.done.by).name}`, tone: "resolved" };
  if (task.owner.kind === "person") return { text: `${personById(task.owner.person).name} cuida disso`, tone: "ink" };
  switch (taskStatus(task)) {
    case "group":
      return { text: "Perguntado no grupo", tone: "pending" };
    default:
      return { text: "Sem responsável", tone: "pending" };
  }
}

/**
 * The "Como está" line of a recado's detail page, or `null` when it would only repeat what the steps already say
 * ("Registrado", "Agenda criada"). It is shown when the recado has a task: then it says who acts on it.
 */
export function recadoOwnerState(r: Recado, tasks: Task[]): ReturnType<typeof recadoStatus> | null {
  if (!r.taskId || !tasks.some((t) => t.id === r.taskId)) return null;
  return recadoStatus(r, tasks);
}

export const toneClass = { ink: "text-ink", pending: "text-pending", resolved: "text-resolved" };

export function WeekView() {
  const { state } = useAgente();
  const reduce = useReducedMotion();
  return (
    <div className="flex flex-col gap-4">
      <ol className="flex gap-1 sm:gap-2" aria-label="Recados por dia">
        {state.weekDays.map((d, i) => (
          <motion.li
            key={d.date}
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: easeOutSoft, delay: 0.04 * i }}
            aria-current={d.today ? "date" : undefined}
            className={`flex min-w-0 grow basis-0 flex-col items-center gap-[6px] rounded-md py-3 ${d.today ? "bg-ink" : "bg-bg"}`}
          >
            <span className={`text-xs leading-4 font-medium ${d.today ? "text-primary" : "text-ink-muted"}`}>{d.short}</span>
            <span
              className={`text-[24px] leading-[28px] font-black ${d.today ? "text-white" : d.count ? "text-ink" : "text-ink-muted"}`}
            >
              {d.date}
            </span>
            <span
              className={`text-xs leading-4 ${d.count ? "font-bold" : ""} ${d.today ? "text-white" : d.count ? "text-ink" : "text-ink-muted"}`}
            >
              {d.count ? (
                <>
                  <span className="hidden md:inline">{d.count} {d.count === 1 ? "recado" : "recados"}</span>
                  <span className="md:hidden" aria-label={`${d.count} ${d.count === 1 ? "recado" : "recados"}`}>
                    {d.count}
                  </span>
                </>
              ) : (
                <span aria-label="nenhum recado">—</span>
              )}
            </span>
          </motion.li>
        ))}
      </ol>

      {/* Paper splits today and the earlier days into two white blocks. */}
      {[state.weekGroups.slice(0, 1), state.weekGroups.slice(1)].filter((groups) => groups.length > 0).map((groups, bi) => (
        <motion.div
          key={bi}
          initial={reduce ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: easeOutSoft, delay: 0.12 + 0.06 * bi }}
          className="flex flex-col rounded-md bg-bg px-4 py-2 md:px-[20px]"
        >
          {groups.map((g) => (
            <div key={g.id}>
              <div className="flex items-baseline justify-between border-b-2 border-dashed border-rule py-3">
                <h3 className="text-lg leading-[26px] font-bold text-ink">{g.label}</h3>
                <p className="text-sm leading-[18px] font-semibold text-ink-muted">
                  {g.items.length} {g.items.length === 1 ? "recado" : "recados"}
                </p>
              </div>
              <ul>
                {g.items.map((it, i) => {
                  const task = it.taskId ? state.tasks.find((t) => t.id === it.taskId) : undefined;
                  const doneBy = task?.done ? personById(task.done.by).name : null;
                  const many = g.items.length > 1;
                  const last = i === g.items.length - 1;
                  return (
                    <li
                      key={it.time}
                      className={`flex flex-wrap items-center gap-x-3 gap-y-1 md:flex-nowrap md:gap-[20px] ${
                        many ? `py-[14px] ${last ? "" : "border-b border-primary-soft"}` : "pt-[14px] pb-[18px]"
                      }`}
                    >
                      <span className="w-[48px] shrink-0 text-base leading-[22px] font-semibold text-ink md:w-[56px]">{it.time}</span>
                      <span className="min-w-0 grow basis-0 text-base leading-[22px] font-semibold [overflow-wrap:anywhere] text-ink">{it.quote}</span>
                      {doneBy && <span className="shrink-0 text-xs leading-[18px] font-medium text-resolved">Feito por {doneBy}</span>}
                      <CategoryChip category={it.category} />
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </motion.div>
      ))}
    </div>
  );
}
