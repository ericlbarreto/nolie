import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import { easeOutSoft } from "../../components/motion";
import type { Recado, Task } from "./data";
import { personById, taskStatus, useAgente } from "./state";

export type RecadosView = "hoje" | "semana";

export function Recados({ view, onView }: { view: RecadosView; onView: (v: RecadosView) => void }) {
  const reduce = useReducedMotion();
  return (
    <section
      id="recados"
      aria-labelledby="recados-title"
      className="flex scroll-mt-6 flex-col rounded-[16px] bg-[#F6F5F8] p-5 md:p-[28px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 pb-[14px]">
        <div className="flex flex-col gap-[2px]">
          <h2 id="recados-title" className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">
            Recados
          </h2>
          <p className="text-[14px] leading-5 text-ink-muted">O que o Seu José contou à pulseira e o que o agente fez.</p>
        </div>
        <ViewToggle view={view} onView={onView} />
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={view}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: 0.28, ease: easeOutSoft }}
        >
          {view === "hoje" ? <TodayList /> : <WeekView />}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}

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
  const link = "font-medium text-ink underline underline-offset-4";
  const cheapest = proof.prices ? [...proof.prices.offers].sort((a, b) => a.price.localeCompare(b.price, "pt-BR", { numeric: true }))[0] : undefined;
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs leading-[18px] text-ink-muted" data-testid="proof">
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

export const toneClass = { ink: "text-ink", pending: "text-pending", resolved: "text-resolved" };

function TodayList() {
  const { state } = useAgente();
  return (
    <ul>
      {state.recados.length === 0 && <li className="py-[18px] text-sm text-ink-muted">Nenhum recado hoje.</li>}
      {state.recados.map((r, i) => {
        const s = recadoStatus(r, state.tasks);
        return (
          <li
            key={r.id}
            className={`flex flex-wrap gap-x-[20px] gap-y-2 py-[18px] md:flex-nowrap ${
              i === 0 ? "border-t border-ink" : "border-t border-rule"
            } ${i === state.recados.length - 1 ? "border-b border-b-rule" : ""}`}
          >
            <p className="w-[52px] shrink-0 text-sm leading-[22px] font-semibold text-ink">{r.time}</p>
            <div className="flex min-w-0 grow basis-0 flex-col gap-1">
              <p className="text-[16px] leading-[22px] font-medium text-ink">{r.quote}</p>
              <p className="text-sm leading-[22px] text-ink-muted">{r.action}</p>
              {r.proof && <Proof proof={r.proof} />}
            </div>
            <div className="flex shrink-0 basis-full items-baseline gap-2 pl-[72px] md:w-[150px] md:basis-auto md:flex-col md:items-end md:gap-[2px] md:pl-0">
              <p className="text-xs leading-[18px] text-ink-muted">{r.category}</p>
              <AnimatePresence mode="wait" initial={false}>
                <motion.p
                  key={s.text}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.25 }}
                  className={`text-[14px] leading-5 font-medium md:text-right ${toneClass[s.tone]} transition-colors`}
                >
                  {r.status === "Aguardando conferência" && !r.taskId ? (
                    <Link to={`/agente/recados/${encodeURIComponent(r.id)}`} className="underline underline-offset-4">{s.text}: conferir</Link>
                  ) : s.text}
                </motion.p>
              </AnimatePresence>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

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
                      className={`flex items-center gap-3 md:gap-[20px] ${
                        many ? `py-[14px] ${last ? "" : "border-b border-primary-soft"}` : "pt-[14px] pb-[18px]"
                      }`}
                    >
                      <span className="w-[48px] shrink-0 text-base leading-[22px] font-black text-ink md:w-[56px]">{it.time}</span>
                      <span className="min-w-0 grow basis-0 text-base leading-[22px] font-semibold text-ink">{it.quote}</span>
                      <span
                        className={`shrink-0 text-xs leading-[18px] ${doneBy ? "font-medium text-resolved" : "text-ink-muted"}`}
                      >
                        {doneBy ? `Feito por ${doneBy}` : it.category}
                      </span>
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
