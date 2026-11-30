import { type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { mapsUrl, type Task } from "./data";
import { RecadoRow, TaskRow, recadoPath, taskPath } from "./home-cards";
import { rankTasks, recadoWeight } from "./priority";
import { PriceOffers, AskMenu, OwnerLabel } from "./tasks";
import { Proof, ViewToggle, WeekView, recadoOwnerState, toneClass, type RecadosView } from "./recados";
import { personById, taskStatus, useAgente } from "./state";
import { AgentSteps, useMessageDetail } from "./agent-steps";
import { RelatedCard, relatedDay } from "./related-card";
import { CheckCard } from "./check-card";
import { EventScene, SceneSkeleton } from "./event-scene/scene";
import { motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { useSceneDetail } from "./event-scene/use-scene-detail";
import { DarkButton, DrawnCheck, Initial } from "./ui";
import { CategoryChip } from "./category";
import { SeeMore } from "./see-more";
import { canMap, PharmacyMap } from "./pharmacy-map";
import { pharmacyPanel } from "./pharmacy-panel";
import { PharmacyHint, useHomeAddress } from "./pharmacy-search";
import { liveEnabled, toRecado } from "./live";
import { Sparkle } from "../../components/brand";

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

/** `wide`: the header lines up with content centred at up to 1200 px (the event scene). */
function Shell({ back, title, subtitle, children, wide = false }: { back: { to: string; label: string }; title: string; subtitle?: ReactNode; children?: ReactNode; wide?: boolean }) {
  return (
    <div className="flex flex-col gap-6 px-5 pt-7 pb-14 md:px-16 md:pt-9">
      <div className={`flex flex-col gap-3 ${wide ? "mx-auto w-full max-w-[1200px]" : ""}`}>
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

const card = "flex min-w-0 flex-col gap-3 rounded-lg border border-rule bg-white p-5 md:p-7";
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
    <Shell back={{ to: "/painel", label: "Painel" }} title="Precisa de alguém" subtitle="Tudo o que o Seu José pediu e ainda precisa de uma pessoa da família. O que está sem responsável aparece primeiro.">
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
    <Shell back={{ to: "/painel", label: "Painel" }} title="Recados" subtitle={waiting > 0 ? `${waiting} ${waiting === 1 ? "recado espera" : "recados esperam"} a conferência de uma pessoa.` : "O que o Seu José contou à pulseira e o que o agente fez."}>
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

/** Where the task stands, as a coloured band with the one action that moves it forward. */
function OwnerBand({ task }: { task: Task }) {
  const { dispatch } = useAgente();
  const status = taskStatus(task);
  if (task.done) {
    return (
      <section aria-label="Situação" className="flex flex-wrap items-center gap-3 rounded-lg bg-resolved-soft px-5 py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-resolved text-white"><DrawnCheck size={16} /></span>
        <p className="text-base leading-6 font-semibold text-resolved">Feito por {personById(task.done.by).name} · {task.done.when}</p>
      </section>
    );
  }
  if (status === "owned" && task.owner.kind === "person") {
    const p = personById(task.owner.person);
    return (
      <section aria-label="Situação" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-primary-soft px-5 py-4">
        <div className="flex items-center gap-3">
          <Initial letter={p.initial} size={36} tone="primary" />
          <div className="flex flex-col">
            <p className="text-base leading-6 font-semibold text-ink">{p.name} cuida disso</p>
            <p className="text-[13px] leading-[18px] text-ink-muted">{/^às /.test(task.owner.since) ? `assumiu ${task.owner.since}` : task.owner.since === "agora" ? "assumiu agora" : `desde ${task.owner.since}`}{task.owner.via ? ` · ${task.owner.via}` : ""}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <AskMenu taskId={task.id} label="Passar para outra pessoa" />
          <DarkButton onClick={() => dispatch({ type: "done", taskId: task.id })}>Marcar como feito</DarkButton>
        </div>
      </section>
    );
  }
  return (
    <section aria-label="Situação" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EBCB8B] bg-pending-soft px-5 py-4">
      <div className="flex items-center gap-3">
        <span className="dot-ping relative flex size-3 shrink-0 rounded-full bg-pending text-pending" />
        <div className="flex flex-col">
          <p className="text-base leading-6 font-semibold text-pending">{status === "group" ? "Perguntado à família, ninguém respondeu ainda" : "Ninguém ficou com isso ainda"}</p>
          <p className="text-[13px] leading-[18px] text-ink-muted">Assuma você ou peça para alguém da família.</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <DarkButton onClick={() => dispatch({ type: "take", taskId: task.id })}>Eu cuido disso</DarkButton>
        <AskMenu taskId={task.id} label="Pedir para alguém" withChevron />
      </div>
    </section>
  );
}

/** What he said, big, as a quote: the reason the task exists. */
function QuoteBlock({ quote, when, detail }: { quote: string; when: string; detail?: string }) {
  return (
    <section aria-labelledby="t-disse" className="relative flex flex-col gap-2 overflow-hidden rounded-lg bg-paper px-6 py-5 pl-7">
      <span aria-hidden className="absolute top-0 bottom-0 left-0 w-1 bg-primary" />
      <h2 id="t-disse" className="flex items-center gap-2 text-[13px] leading-4 font-medium text-primary-strong">
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" /></svg>
        Seu José disse na pulseira · {when}
      </h2>
      <p className="text-[22px] leading-[32px] font-medium tracking-[-0.01em] text-ink">{quote}</p>
      {detail && <p className="text-sm leading-[22px] text-ink-muted">{detail}</p>}
    </section>
  );
}

/** One task in full: where it stands, what he said, the prices and the place, what the agent did, and its history. */
export function TaskDetailPage() {
  const { taskId } = useParams();
  const { state } = useAgente();
  const back = { to: "/painel", label: "Painel" };
  const task = state.tasks.find((t) => t.id === taskId);
  const home = useHomeAddress();
  if (!task) return <NotFound what="essa tarefa" back={back} />;
  const panel = pharmacyPanel({ isMedicine: task.category === "Remédio", live: liveEnabled, pharmacyCount: task.pharmacies?.length ?? 0, hasAddress: home.has });
  const recado = state.recados.find((r) => r.taskId === task.id);

  const steps: { when: string; text: string; tone: "ink" | "primary" | "resolved" }[] = [{ when: task.requestedAt, text: "O Seu José pediu e o agente criou a tarefa.", tone: "ink" }];
  if (task.owner.kind === "person") steps.push({ when: task.owner.since === "agora" ? "agora" : task.owner.since, text: `${personById(task.owner.person).name} assumiu${task.owner.via ? ` ${task.owner.via}` : ""}.`, tone: "primary" });
  if (task.owner.kind === "group") steps.push({ when: "", text: "Perguntado à família. Quem responder primeiro fica com a tarefa.", tone: "primary" });
  if (task.done) steps.push({ when: task.done.when, text: `${personById(task.done.by).name} marcou como feito.`, tone: "resolved" });
  const dot = { ink: "bg-ink", primary: "bg-primary-strong", resolved: "bg-resolved" };

  return (
    <Shell back={back} title={task.title} subtitle={<span className="flex flex-wrap items-center gap-2"><CategoryChip category={task.category} /> pedido às {task.requestedAt}</span>}>
      <div className="flex max-w-[1100px] flex-col gap-6">
        <OwnerBand task={task} />
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-6">
            {task.quote && <QuoteBlock quote={task.quote} when={task.requestedAt} detail={task.detail} />}
            {task.category === "Remédio" && (
              <Link to="/config?tab=remedios" className="w-fit rounded-sm text-[14px] leading-5 font-medium text-primary-strong underline-offset-4 hover:underline">Remédios cadastrados →</Link>
            )}

            {(panel === "no-address" || panel === "search") && <PharmacyHint panel={panel} taskId={task.id} />}

            {task.pharmacies?.length ? (
              <>
                <section className={card} aria-labelledby="t-farmacias">
                  <h2 id="t-farmacias" className={h2}>Farmácias perto da casa</h2>
                  {canMap(task.home, task.pharmacies) && <PharmacyMap home={task.home!} pharmacies={task.pharmacies} />}
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {task.pharmacies.map((ph, i) => (
                      <li key={`${ph.name}-${i}`} className={`flex items-center justify-between gap-4 rounded-xl px-4 py-[14px] ${i === 0 ? "border-[1.5px] border-ink bg-white" : "border border-rule bg-white"}`}>
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <p className="flex flex-wrap items-center gap-2 text-[15px] leading-5 font-semibold text-ink">
                            <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-strong text-[12px] leading-none font-semibold text-white">{i + 1}</span>
                            {ph.name}
                            {i === 0 && <span className="rounded-full bg-paper px-2.5 py-0.5 text-[12px] leading-4 font-medium text-ink">Mais perto</span>}
                          </p>
                          <p className="text-[13px] leading-[18px] text-ink-muted">{[ph.distance, ph.address, ph.hours].filter(Boolean).join(" · ")}</p>
                        </div>
                        <a href={ph.routeUrl ?? mapsUrl(`${ph.name}, ${ph.address}`)} target="_blank" rel="noreferrer" className="shrink-0 rounded-sm text-[14px] leading-5 font-semibold text-primary-strong md:whitespace-nowrap underline-offset-4 hover:underline">Ver rota →</a>
                      </li>
                    ))}
                  </ul>
                </section>
                {task.prices && (
                  <section className={card} aria-labelledby="t-precos">
                    <h2 id="t-precos" className={h2}>Preços encontrados na internet</h2>
                    <PriceOffers prices={task.prices} />
                  </section>
                )}
              </>
            ) : (task.place || task.prices) && (
              <section className={card} aria-labelledby="t-comprar">
                <h2 id="t-comprar" className={h2}>{task.prices ? "Onde comprar" : "Local"}</h2>
                {task.place && (
                  <div className="flex items-center justify-between gap-4 rounded-md bg-paper px-4 py-[14px]">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-primary-strong">
                        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z" stroke="currentColor" strokeWidth="2" fill="none" /><circle cx="12" cy="9.5" r="2.5" fill="currentColor" /></svg>
                      </span>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <p className="text-sm leading-5 font-medium text-ink">{task.place.name} · {task.place.distance}</p>
                        <p className="text-xs leading-[18px] text-ink-muted">{task.place.detail}</p>
                      </div>
                    </div>
                    <a href={mapsUrl(task.place.mapsQuery)} target="_blank" rel="noreferrer" className="shrink-0 rounded-sm text-[14px] leading-5 font-medium text-primary-strong md:whitespace-nowrap underline-offset-4 hover:underline">Ver rota →</a>
                  </div>
                )}
                {task.prices && <PriceOffers prices={task.prices} />}
              </section>
            )}

            {recado && (
              <section className={card} aria-labelledby="t-agente">
                <h2 id="t-agente" className={`${h2} flex items-center gap-2`}><span className="text-primary-strong"><Sparkle size={16} /></span>O que o agente fez</h2>
                <p className="text-[15px] leading-6 text-ink">{recado.action}</p>
                {hasLinks(recado) && <Proof proof={{ ...recado.proof, prices: undefined }} />}
                <SeeMore to={recadoPath(recado.id)}>Abrir o recado</SeeMore>
              </section>
            )}

            <AgentSteps eventId={task.eventId} />
          </div>

          <aside className="flex flex-col gap-6">
            <section className={card} aria-labelledby="t-passos">
              <h2 id="t-passos" className={h2}>Histórico</h2>
              <ol className="relative flex flex-col gap-4">
                <span aria-hidden className="absolute top-2 bottom-2 left-[4px] w-px bg-rule" />
                {steps.map((st, i) => (
                  <li key={i} className="relative flex gap-3 text-[14px] leading-5">
                    <span className={`relative mt-1.5 size-2.5 shrink-0 rounded-full ring-4 ring-white ${dot[st.tone]}`} />
                    <span className="flex flex-col">
                      {st.when && <span className="font-semibold text-ink">{st.when}</span>}
                      <span className="text-ink-muted">{st.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          </aside>
        </div>
      </div>
    </Shell>
  );
}

/** One recado in full: the phrase, who acts on it (when it has a task), the agent's steps, the prices and its task. */
export function RecadoDetailPage() {
  const { recadoId } = useParams();
  const { state } = useAgente();
  const back = { to: "/agente/recados", label: "Recados" };
  const detail = useMessageDetail(recadoId);
  const { scene, ready } = useSceneDetail(recadoId);
  const reduce = useReducedMotion();
  /** The supporting cards rise in after the scene. */
  const rise = (i: number) => (reduce ? {} : { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.45, ease: easeOutSoft, delay: 0.25 + 0.06 * i } });
  // Only today's recados are in the state; an earlier one (opened from "Já apareceu antes") comes from its detail.
  const base = detail.data ? toRecado(detail.data) : undefined;
  const fetched = base && detail.data ? { ...base, time: `${relatedDay(detail.data.at)} · ${base.time}` } : undefined;
  const recado = state.recados.find((r) => r.id === recadoId) ?? fetched;
  if (!recado) {
    if (!detail.isLoading) return <NotFound what="esse recado" back={back} />;
    return (
      <Shell wide back={back} title="Carregando o recado…">
        <div className="mx-auto w-full max-w-[1200px]"><SceneSkeleton /></div>
      </Shell>
    );
  }
  const s = recadoOwnerState(recado, state.tasks);
  const weight = recadoWeight(recado);
  const task = recado.taskId ? state.tasks.find((t) => t.id === recado.taskId) : undefined;
  // A message that waits for a person puts the confirmation first: it is the one thing to do on this page.
  const waiting = /aguardando/i.test(recado.status ?? "") || weight >= 2;

  return (
    <Shell wide back={back} title={recado.quote} subtitle={<span className="flex flex-wrap items-center gap-2"><CategoryChip category={recado.category} /> {recado.time}</span>}>
      {/* The whole width (up to 1200 px): the agent's scene on top, the supporting cards below in two columns. */}
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
        <CheckCard eventId={recado.id} quote={recado.quote} />

        {liveEnabled ? (ready && scene ? <EventScene detail={scene} /> : <SceneSkeleton />) : <AgentSteps eventId={recado.id} compact={waiting} />}

        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
          {s && !scene && (
            <motion.section {...rise(0)} className={card} aria-labelledby="r-estado">
              <h2 id="r-estado" className={h2}>Como está</h2>
              <p className={`text-[16px] leading-6 font-medium ${weight >= 2 ? "text-pending" : toneClass[s.tone]}`}>{s.text}</p>
            </motion.section>
          )}

          {recado.category === "Saúde" && <motion.div {...rise(1)}><RelatedCard detail={detail.data} /></motion.div>}

          {recado.proof?.prices && (
            <motion.section {...rise(2)} className={card} aria-labelledby="r-precos">
              <h2 id="r-precos" className={h2}>Preços encontrados na web</h2>
              <PriceOffers prices={recado.proof.prices} />
            </motion.section>
          )}

          {task && (
            <motion.section {...rise(3)} className={card} aria-labelledby="r-tarefa">
              <h2 id="r-tarefa" className={h2}>Tarefa criada</h2>
              <Link to={taskPath(task.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-paper px-4 py-3.5 hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
                <span className="text-[15px] leading-6 font-medium text-ink">{task.title}</span>
                <OwnerLabel task={task} />
              </Link>
            </motion.section>
          )}

          {scene && (
            <motion.details {...rise(4)} className="rounded-[16px] border border-rule bg-white px-5 py-3 lg:col-span-2">
              <summary className="cursor-pointer text-[14px] leading-6 font-medium text-ink-muted">Passo a passo técnico</summary>
              <div className="pt-3"><AgentSteps eventId={recado.id} compact={waiting} /></div>
            </motion.details>
          )}
        </div>
      </div>
    </Shell>
  );
}
