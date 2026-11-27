import { type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { mapsUrl, type Task } from "./data";
import { RecadoRow, TaskRow, recadoPath, taskPath } from "./home-cards";
import { rankTasks, recadoWeight } from "./priority";
import { PriceOffers, AskMenu, OwnerLabel } from "./tasks";
import { Proof, ViewToggle, WeekView, recadoStatus, toneClass, type RecadosView } from "./recados";
import { personById, taskStatus, useAgente } from "./state";
import { AgentSteps } from "./agent-steps";
import { CheckCard } from "./check-card";
import { DarkButton, LineButton } from "./ui";

/**
 * The pages behind the home cards: the full lists (`/agente/tarefas`, `/agente/recados`) and the detail page of
 * one task or one recado. They read the same state as the home (see `provider.tsx`).
 */

/**
 * "← Voltar": back in history when the visitor came from another screen of the app (the Painel, the home, a
 * list), otherwise to the given page (a link opened directly).
 */
function BackLink({ back }: { back: { to: string; label: string } }) {
  const navigate = useNavigate();
  const cls = "inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-sm text-[14px] leading-5 font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline";
  const inApp = typeof window !== "undefined" && ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;
  return inApp ? (
    <button type="button" onClick={() => navigate(-1)} className={cls}>
      <span aria-hidden>←</span> Voltar
    </button>
  ) : (
    <Link to={back.to} className={cls}>
      <span aria-hidden>←</span> {back.label}
    </Link>
  );
}

function Shell({ back, title, subtitle, children }: { back: { to: string; label: string }; title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6 px-5 pt-7 pb-14 md:px-16 md:pt-9">
      <div className="flex flex-col gap-3">
        <BackLink back={back} />
        <h1 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-ink md:text-2xl md:leading-[38px] md:tracking-[-0.025em]">{title}</h1>
        {subtitle && <p className="max-w-[760px] text-base leading-[26px] text-ink-muted">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

function NotFound({ what, back }: { what: string; back: { to: string; label: string } }) {
  return (
    <Shell back={back} title={`Não encontrei ${what}`}>
      <p className="max-w-[560px] text-base leading-[26px] text-ink-muted">Ele pode ter sido corrigido ou a lista ainda está carregando. Volte e abra de novo.</p>
    </Shell>
  );
}

/** The links that prove what the agent did (Google event, .ics). The prices are shown in their own block. */
const hasLinks = (r: { proof?: { googleLink?: string; agendaIcs?: string } }) => !!(r.proof?.googleLink || r.proof?.agendaIcs);

const card = "flex flex-col gap-3 rounded-lg border border-rule bg-white p-5 md:p-7";
const h2 = "text-[18px] leading-6 font-semibold tracking-[-0.01em] text-ink";

/* -------------------------------------------------------------- lists */

type Filter = "abertas" | "andamento" | "feitas" | "todas";
const FILTERS: { id: Filter; label: string; match: (t: Task) => boolean }[] = [
  { id: "abertas", label: "Em aberto", match: (t) => ["open", "group"].includes(taskStatus(t)) },
  { id: "andamento", label: "Em andamento", match: (t) => taskStatus(t) === "owned" },
  { id: "feitas", label: "Feitas", match: (t) => !!t.done },
  { id: "todas", label: "Todas", match: () => true },
];

/** Every task, with a filter. Same rows as the home, most urgent first. */
export function TasksPage() {
  const { state } = useAgente();
  const [params, setParams] = useSearchParams();
  const current = FILTERS.find((f) => f.id === params.get("filtro")) ?? FILTERS[0]!;
  const list = rankTasks(state.tasks.filter(current.match));
  return (
    <Shell back={{ to: "/agente", label: "Agente" }} title="Precisa de alguém" subtitle="Tudo o que o Seu José pediu e ainda precisa de uma pessoa da família. O que está sem responsável aparece primeiro.">
      <div role="tablist" aria-label="Filtrar tarefas" className="flex w-fit max-w-full flex-wrap gap-1 rounded-full bg-paper p-1">
        {FILTERS.map((f) => {
          const n = state.tasks.filter(f.match).length;
          const on = f.id === current.id;
          return (
            <button key={f.id} type="button" role="tab" aria-selected={on} onClick={() => setParams(f.id === "abertas" ? {} : { filtro: f.id })} className={`cursor-pointer rounded-full px-4 py-2 text-[14px] leading-[18px] font-medium transition-colors ${on ? "bg-white text-ink shadow-[0_1px_2px_rgba(20,16,40,0.08)]" : "text-ink-muted hover:text-ink"}`}>
              {f.label} <span className="text-ink-muted">{n}</span>
            </button>
          );
        })}
      </div>
      <div className="flex max-w-[860px] flex-col gap-3" role="tabpanel">
        {list.length === 0 ? <p className="rounded-lg bg-paper px-5 py-6 text-sm leading-5 text-ink-muted">Nenhuma tarefa nesta lista.</p> : list.map((t) => <TaskRow key={t.id} task={t} />)}
      </div>
    </Shell>
  );
}

/** Every recado of today (as rows that open) or the week. */
export function RecadosPage() {
  const { state } = useAgente();
  const [params, setParams] = useSearchParams();
  const view: RecadosView = params.get("vista") === "semana" ? "semana" : "hoje";
  const setView = (v: RecadosView) => setParams(v === "semana" ? { vista: "semana" } : {}, { replace: true });
  const waiting = state.recados.filter((r) => recadoWeight(r) >= 2).length;
  return (
    <Shell back={{ to: "/agente", label: "Agente" }} title="Recados" subtitle={waiting > 0 ? `${waiting} ${waiting === 1 ? "recado espera" : "recados esperam"} a conferência de uma pessoa.` : "O que o Seu José contou à pulseira e o que o agente fez."}>
      <div className="flex max-w-[860px] flex-col gap-4">
        <ViewToggle view={view} onView={setView} />
        {view === "hoje" ? (
          state.recados.length === 0 ? <p className="py-4 text-sm text-ink-muted">Nenhum recado hoje.</p> : <ul className="border-y border-rule">{state.recados.map((r) => <RecadoRow key={r.id} recado={r} tasks={state.tasks} />)}</ul>
        ) : (
          <WeekView />
        )}
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------- details */

/** One task in full: what he said, what the agent did, where to buy, the prices, who has it and the steps. */
export function TaskDetailPage() {
  const { taskId } = useParams();
  const { state, dispatch } = useAgente();
  const back = { to: "/agente/tarefas", label: "Precisa de alguém" };
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return <NotFound what="essa tarefa" back={back} />;
  const status = taskStatus(task);
  const recado = state.recados.find((r) => r.taskId === task.id);

  const steps: { when: string; text: string }[] = [{ when: task.requestedAt, text: "O Seu José pediu e o agente criou a tarefa." }];
  if (task.owner.kind === "person") steps.push({ when: task.owner.since === "agora" ? "agora" : task.owner.since, text: `${personById(task.owner.person).name} assumiu${task.owner.via ? ` ${task.owner.via}` : ""}.` });
  if (task.owner.kind === "group") steps.push({ when: "", text: "Perguntado no grupo da família. Quem responder primeiro fica com a tarefa." });
  if (task.done) steps.push({ when: task.done.when, text: `${personById(task.done.by).name} marcou como feito.` });

  return (
    <Shell back={back} title={task.title} subtitle={`${task.category} · pedido às ${task.requestedAt}`}>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          {task.quote && (
            <section className={card} aria-labelledby="t-disse">
              <h2 id="t-disse" className={h2}>O que ele disse</h2>
              <p className="text-[20px] leading-[30px] font-medium text-ink">{task.quote}</p>
              {task.detail && <p className="text-sm leading-[22px] text-ink-muted">{task.detail}</p>}
            </section>
          )}

          {recado && (
            <section className={card} aria-labelledby="t-agente">
              <h2 id="t-agente" className={h2}>O que o agente fez</h2>
              <p className="text-[15px] leading-6 text-ink">{recado.action}</p>
              {hasLinks(recado) && <Proof proof={{ ...recado.proof, prices: undefined }} />}
              <Link to={recadoPath(recado.id)} className="w-fit rounded-sm text-[14px] leading-5 font-medium text-ink underline underline-offset-4">Abrir o recado →</Link>
            </section>
          )}

          <AgentSteps eventId={task.eventId} />

          {(task.place || task.prices) && (
            <section className={card} aria-labelledby="t-comprar">
              <h2 id="t-comprar" className={h2}>{task.prices ? "Onde comprar" : "Local"}</h2>
              {task.place && (
                <div className="flex items-center justify-between gap-4 rounded-md bg-paper px-4 py-[14px]">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <p className="text-sm leading-5 font-medium text-ink">{task.place.name} · {task.place.distance}</p>
                    <p className="text-xs leading-[18px] text-ink-muted">{task.place.detail}</p>
                  </div>
                  <a href={mapsUrl(task.place.mapsQuery)} target="_blank" rel="noreferrer" className="shrink-0 rounded-sm text-[14px] leading-5 font-medium whitespace-nowrap text-ink underline-offset-4 hover:underline">Ver rota →</a>
                </div>
              )}
              {task.prices && <PriceOffers prices={task.prices} />}
            </section>
          )}
        </div>

        <aside className="flex flex-col gap-6">
          <section className={card} aria-labelledby="t-quem">
            <h2 id="t-quem" className={h2}>Quem cuida</h2>
            {status === "done" ? <p className="text-[14px] leading-5 font-medium text-resolved">Feito</p> : <OwnerLabel task={task} />}
            {status !== "done" && (
              <div className="flex flex-wrap gap-2 pt-1">
                {status === "open" ? (
                  <>
                    <DarkButton onClick={() => dispatch({ type: "take", taskId: task.id })}>Eu cuido disso</DarkButton>
                    <AskMenu taskId={task.id} label="Pedir para alguém" withChevron />
                  </>
                ) : (
                  <>
                    <AskMenu taskId={task.id} label="Passar para outra pessoa" />
                    <LineButton onClick={() => dispatch({ type: "done", taskId: task.id })}>Marcar como feito</LineButton>
                  </>
                )}
              </div>
            )}
          </section>
          <section className={card} aria-labelledby="t-passos">
            <h2 id="t-passos" className={h2}>Histórico</h2>
            <ol className="flex flex-col gap-3">
              {steps.map((s, i) => (
                <li key={i} className="flex gap-3 text-[14px] leading-5">
                  <span className="w-[52px] shrink-0 font-semibold text-ink">{s.when}</span>
                  <span className="text-ink-muted">{s.text}</span>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </Shell>
  );
}

/** One recado in full: the phrase, the state, what the agent did with it, the proof, and its task. */
export function RecadoDetailPage() {
  const { recadoId } = useParams();
  const { state } = useAgente();
  const back = { to: "/agente/recados", label: "Recados" };
  const recado = state.recados.find((r) => r.id === recadoId);
  if (!recado) return <NotFound what="esse recado" back={back} />;
  const s = recadoStatus(recado, state.tasks);
  const weight = recadoWeight(recado);
  const task = recado.taskId ? state.tasks.find((t) => t.id === recado.taskId) : undefined;
  // A message that waits for a person puts the confirmation first: it is the one thing to do on this page.
  const waiting = /aguardando/i.test(recado.status ?? "") || weight >= 2;

  return (
    <Shell back={back} title={recado.quote} subtitle={`${recado.time} · ${recado.category}`}>
      <div className="grid max-w-[900px] gap-6">
        <CheckCard eventId={recado.id} quote={recado.quote} />

        <section className={card} aria-labelledby="r-estado">
          <h2 id="r-estado" className={h2}>Como está</h2>
          <p className={`text-[16px] leading-6 font-medium ${weight >= 2 ? "text-pending" : toneClass[s.tone]}`}>{s.text || "Registrado"}</p>
        </section>

        {!waiting && (
          <section className={card} aria-labelledby="r-agente">
            <h2 id="r-agente" className={h2}>O que o agente fez</h2>
            <p className="text-[15px] leading-6 text-ink">{recado.action}</p>
            {hasLinks(recado) && <Proof proof={{ ...recado.proof, prices: undefined }} />}
          </section>
        )}

        <AgentSteps eventId={recado.id} compact={waiting} />

        {recado.proof?.prices && (
          <section className={card} aria-labelledby="r-precos">
            <h2 id="r-precos" className={h2}>Preços</h2>
            <PriceOffers prices={recado.proof.prices} />
          </section>
        )}

        {task && (
          <section className={card} aria-labelledby="r-tarefa">
            <h2 id="r-tarefa" className={h2}>Tarefa criada</h2>
            <Link to={taskPath(task.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-paper px-4 py-3.5 hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
              <span className="text-[15px] leading-6 font-medium text-ink">{task.title}</span>
              <OwnerLabel task={task} />
            </Link>
          </section>
        )}
      </div>
    </Shell>
  );
}
