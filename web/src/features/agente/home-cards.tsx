import { Link } from "react-router";
import type { Recado, Task } from "./data";
import { HOME_LIMIT, priceValue, rankRecados, rankTasks, recadoWeight } from "./priority";
import { recadoStatus, toneClass } from "./recados";
import { taskStatus, useAgente } from "./state";
import { AskMenu, OwnerLabel } from "./tasks";
import { DarkButton, LineButton } from "./ui";

/**
 * The cards on the Agente home. Each one shows only the few items that matter most (HOME_LIMIT) and sends the
 * rest to a list page; every item opens its own detail page.
 */

export const taskPath = (id: string) => `/agente/tarefas/${encodeURIComponent(id)}`;
export const recadoPath = (id: string) => `/agente/recados/${encodeURIComponent(id)}`;

const seeAll = "inline-flex items-center gap-1 rounded-sm text-[14px] leading-5 font-medium text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

/* ------------------------------------------------------------- summary strip */

/** The state of the day in four numbers. Each number leads to the list behind it. */
export function SummaryStrip() {
  const { state } = useAgente();
  const open = state.tasks.filter((t) => taskStatus(t) === "open").length;
  const waiting = state.recados.filter((r) => recadoWeight(r) >= 2).length;
  const mine = state.tasks.filter((t) => taskStatus(t) === "owned").length;
  const done = state.tasks.filter((t) => t.done).length;
  const tiles = [
    { n: open, label: "sem responsável", to: "/agente/tarefas?filtro=abertas", hot: open > 0 },
    { n: waiting, label: waiting === 1 ? "recado precisa de conferência" : "recados precisam de conferência", to: "/agente/recados", hot: waiting > 0 },
    { n: mine, label: "em andamento", to: "/agente/tarefas?filtro=andamento", hot: false },
    { n: done, label: done === 1 ? "tarefa feita" : "tarefas feitas", to: "/agente/tarefas?filtro=feitas", hot: false },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Resumo do dia">
      {tiles.map((t) => (
        <li key={t.label}>
          <Link to={t.to} className={`flex h-full flex-col gap-1 rounded-[14px] border px-4 py-3.5 transition-colors hover:border-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${t.hot ? "border-[#EBCB8B] bg-pending-soft" : "border-rule bg-white"}`}>
            <span className={`text-[28px] leading-8 font-semibold tracking-[-0.02em] ${t.hot ? "text-pending" : "text-ink"}`}>{t.n}</span>
            <span className="text-[13px] leading-[18px] text-ink-muted">{t.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------- tasks */

function cheapest(task: Task) {
  const offers = task.prices?.offers ?? [];
  return offers.length ? [...offers].sort((a, b) => priceValue(a.price) - priceValue(b.price))[0] : undefined;
}

/** One task, short: title, what he said, one line of facts, and the buttons to act. */
export function TaskRow({ task }: { task: Task }) {
  const { dispatch } = useAgente();
  const status = taskStatus(task);
  const best = cheapest(task);
  const facts = [
    task.place ? `${task.place.name} · ${task.place.distance}` : null,
    best && task.prices ? `${task.prices.offers.length} ${task.prices.offers.length === 1 ? "oferta" : "ofertas"} a partir de ${best.price}${task.prices.source === "web" ? "" : " (exemplo)"}` : null,
  ].filter((x): x is string => !!x);

  return (
    <article className={`flex flex-col gap-3 rounded-lg p-5 ${status === "done" ? "bg-resolved-soft" : "bg-[#F6F5F8]"}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-xs leading-[18px] text-ink-muted">{task.category} · pedido às {task.requestedAt}</p>
          <h3 className="text-[18px] leading-[26px] font-semibold text-ink">
            <Link to={taskPath(task.id)} className={`rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${status === "done" ? "text-ink-muted line-through" : ""}`}>{task.title}</Link>
          </h3>
          {task.quote && <p className="text-sm leading-[22px] text-ink-muted">{task.quote}</p>}
        </div>
        {status === "done" ? (
          <p className="text-[14px] leading-5 font-medium text-resolved">Feito</p>
        ) : (
          <OwnerLabel task={task} />
        )}
      </div>
      {facts.length > 0 && <p className="text-[13px] leading-5 text-ink">{facts.join("  ·  ")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {status === "open" && <DarkButton onClick={() => dispatch({ type: "take", taskId: task.id })}>Eu cuido disso</DarkButton>}
        {status === "open" && <AskMenu taskId={task.id} label="Pedir para alguém" withChevron />}
        {(status === "owned" || status === "group") && <LineButton onClick={() => dispatch({ type: "done", taskId: task.id })}>Marcar como feito</LineButton>}
        <Link to={taskPath(task.id)} className={`${seeAll} ml-auto`}>Ver detalhes <span aria-hidden>→</span></Link>
      </div>
    </article>
  );
}

/** "Precisa de alguém" on the home: the three that matter most, never the finished ones. */
export function NeedsSomeoneHome() {
  const { state } = useAgente();
  const pending = rankTasks(state.tasks.filter((t) => !t.done));
  const shown = pending.slice(0, HOME_LIMIT);
  const hidden = pending.length - shown.length;
  return (
    <section aria-labelledby="precisa-title" className="flex flex-col gap-3 rounded-[16px] border border-[#E4E1E8] bg-white p-5 md:p-[28px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-1">
        <div className="flex flex-col gap-0.5">
          <h2 id="precisa-title" className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">Precisa de alguém</h2>
          <p className="text-[14px] leading-5 text-ink-muted">
            {pending.length === 0 ? "Nada esperando ninguém." : pending.length <= HOME_LIMIT ? `${pending.length} ${pending.length === 1 ? "tarefa em aberto" : "tarefas em aberto"}.` : `As ${HOME_LIMIT} mais urgentes de ${pending.length}. Sem responsável vem primeiro.`}
          </p>
        </div>
        <Link to="/agente/tarefas" className={seeAll}>Ver todas<span aria-hidden>→</span></Link>
      </div>
      {shown.length === 0 && <p className="rounded-lg bg-resolved-soft px-5 py-4 text-sm leading-5 text-resolved">Tudo resolvido por enquanto.</p>}
      {shown.map((t) => <TaskRow key={t.id} task={t} />)}
      {hidden > 0 && (
        <Link to="/agente/tarefas" className="rounded-lg border border-dashed border-rule px-5 py-3 text-center text-[14px] leading-5 font-medium text-ink hover:bg-[#F6F5F8]">
          Mais {hidden} {hidden === 1 ? "tarefa" : "tarefas"} →
        </Link>
      )}
    </section>
  );
}

/* ----------------------------------------------------------------- recados */

/** One recado as a row that opens its page. `tasks` gives its status (who has it). */
export function RecadoRow({ recado, tasks }: { recado: Recado; tasks: Task[] }) {
  const s = recadoStatus(recado, tasks);
  const weight = recadoWeight(recado);
  return (
    <li className="border-t border-rule first:border-t-0">
      <Link to={recadoPath(recado.id)} className="flex flex-wrap gap-x-5 gap-y-1.5 rounded-sm py-4 hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink md:flex-nowrap">
        <p className="w-[52px] shrink-0 text-sm leading-[22px] font-semibold text-ink">{recado.time}</p>
        <div className="flex min-w-0 grow basis-0 flex-col gap-0.5">
          <p className="text-[16px] leading-[22px] font-medium text-ink">{recado.quote}</p>
          <p className="line-clamp-2 text-sm leading-[22px] text-ink-muted">{recado.action}</p>
        </div>
        <div className="flex shrink-0 basis-full items-baseline gap-2 pl-[72px] md:w-[150px] md:basis-auto md:flex-col md:items-end md:gap-0.5 md:pl-0">
          <p className="text-xs leading-[18px] text-ink-muted">{recado.category}</p>
          <p className={`text-[14px] leading-5 font-medium md:text-right ${weight >= 2 ? "text-pending" : toneClass[s.tone]}`}>{s.text}</p>
          {weight >= 2 && <span className="text-[13px] leading-[18px] font-semibold text-ink underline underline-offset-4">Conferir →</span>}
        </div>
      </Link>
    </li>
  );
}

/** "Recados" on the home: the three most recent, with whatever waits for a person pinned first. */
export function RecadosHome() {
  const { state } = useAgente();
  const ranked = rankRecados(state.recados);
  const shown = ranked.slice(0, HOME_LIMIT);
  const hidden = ranked.length - shown.length;
  return (
    <section id="recados" aria-labelledby="recados-title" className="flex scroll-mt-6 flex-col rounded-[16px] bg-[#F6F5F8] p-5 md:p-[28px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-2">
        <div className="flex flex-col gap-0.5">
          <h2 id="recados-title" className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">Recados de hoje</h2>
          <p className="text-[14px] leading-5 text-ink-muted">O que o Seu José contou à pulseira e o que o agente fez.</p>
        </div>
        <Link to="/agente/recados" className={seeAll}>Ver todos<span aria-hidden>→</span></Link>
      </div>
      {shown.length === 0 ? (
        <p className="py-[18px] text-sm text-ink-muted">Nenhum recado hoje.</p>
      ) : (
        <ul className="border-y border-ink">{shown.map((r) => <RecadoRow key={r.id} recado={r} tasks={state.tasks} />)}</ul>
      )}
      {hidden > 0 && (
        <Link to="/agente/recados" className="mt-3 rounded-lg border border-dashed border-[#D5D1DC] px-5 py-3 text-center text-[14px] leading-5 font-medium text-ink hover:bg-white/60">
          Mais {hidden} {hidden === 1 ? "recado" : "recados"} de hoje →
        </Link>
      )}
    </section>
  );
}
