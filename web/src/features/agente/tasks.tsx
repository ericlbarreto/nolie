import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { mapsUrl, people, viewerId, type PersonId, type PriceInfo, type Task } from "./data";
import { personById, summaryCounts, taskStatus, useAgente, workload } from "./state";
import { ChevronDown, DarkButton, DrawnCheck, Initial, LineButton, PlusIcon } from "./ui";
import { knownPersonId, liveEnabled, useLiveMembers } from "./live";

const layoutTransition = { duration: 0.4, ease: easeOutSoft };

/** The offers the agent found, with where they came from, so the family can check them. */
export function PriceOffers({ prices }: { prices: PriceInfo }) {
  const real = prices.source === "web";
  return (
    <div className="flex flex-col gap-2 rounded-[10px] bg-white px-4 py-[14px]" data-testid="price-offers">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm leading-5 font-medium text-ink">{real ? "Preços encontrados na web" : "Preços de EXEMPLO (não são reais)"}</p>
        <p className="text-xs leading-[18px] text-ink-muted">{real ? `buscado hoje às ${prices.foundAt}` : `exemplo gravado · ${prices.foundAt}`}</p>
      </div>
      <ul className="flex flex-col divide-y divide-rule">
        {prices.offers.map((o) => (
          <li key={o.url} className="flex items-center justify-between gap-3 py-[7px]">
            <span className="min-w-0 truncate text-sm leading-5 text-ink">{o.store}</span>
            <span className="flex shrink-0 items-center gap-3">
              <span className="text-sm leading-5 font-semibold text-ink">{o.price}</span>
              <a href={o.url} target="_blank" rel="noreferrer" className="text-xs leading-[18px] font-medium text-ink underline-offset-4 hover:underline">
                Ver na loja ↗
              </a>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs leading-[18px] text-ink-muted">
        {real ? "Cada oferta tem um link que o agente conferiu. " : ""}Os preços podem mudar. Nada foi comprado: a compra é com vocês.
      </p>
    </div>
  );
}

export function NeedsSomeone() {
  const { state } = useAgente();
  return (
    <section
      aria-labelledby="precisa-title"
      className="flex flex-col gap-3 rounded-[16px] border border-[#E4E1E8] bg-white p-5 md:p-[28px]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-1">
        <h2 id="precisa-title" className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">
          Precisa de alguém
        </h2>
        <motion.p
          key={summaryCounts(state.tasks)}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3 }}
          className="text-[14px] leading-5 text-ink-muted"
          aria-live="polite"
        >
          {summaryCounts(state.tasks)}
        </motion.p>
      </div>
      <LayoutGroup id="tasks">
        {state.tasks.map((t) => (
          <TaskCard key={t.id} task={t} />
        ))}
      </LayoutGroup>
    </section>
  );
}

export function TaskCard({ task }: { task: Task }) {
  const { dispatch } = useAgente();
  const status = taskStatus(task);
  const done = status === "done";

  return (
    <motion.article
      layout
      transition={{ layout: layoutTransition }}
      className={`flex flex-col rounded-lg transition-colors duration-500 ease-out ${
        done ? "gap-0 bg-resolved-soft px-5 py-4" : "gap-[14px] bg-[#F6F5F8] p-5"
      }`}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {done ? (
          <motion.div
            key="done"
            layout="position"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: easeOutSoft }}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
          >
            <div className="flex flex-col gap-[2px]">
              <h3 className="text-[16px] leading-[22px] font-medium text-ink-muted line-through decoration-1">
                {task.title}
              </h3>
              <p className="text-xs leading-[18px] text-ink-muted">
                {task.quote} · {task.done!.quoteWhen}
              </p>
            </div>
            <p className="inline-flex items-center gap-1.5 text-[14px] leading-5 font-medium text-resolved">
              <DrawnCheck />
              Feito por {personById(task.done!.by).name} · {task.done!.when}
            </p>
          </motion.div>
        ) : (
          <motion.div
            key="active"
            layout="position"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: easeOutSoft }}
            className="flex flex-col gap-[14px]"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
              <div className="flex min-w-0 flex-col gap-[2px]">
                <p className="text-xs leading-[18px] text-ink-muted">
                  {task.category} · pedido às {task.requestedAt}
                </p>
                <h3 className="text-[19px] leading-[26px] font-semibold text-ink">{task.title}</h3>
                <p className="text-sm leading-[22px] text-ink-muted">{secondaryLine(task)}</p>
              </div>
              <OwnerLabel task={task} />
            </div>

            {task.place && (
              <div className="flex items-center justify-between gap-4 rounded-[10px] bg-white px-4 py-[14px]">
                <div className="flex min-w-0 flex-col gap-[2px]">
                  <p className="text-sm leading-5 font-medium text-ink">
                    {task.place.name} · {task.place.distance}
                  </p>
                  <p className="text-xs leading-[18px] text-ink-muted">{task.place.detail}</p>
                </div>
                <a
                  href={mapsUrl(task.place.mapsQuery)}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 rounded-sm text-[14px] leading-5 font-medium whitespace-nowrap text-ink underline-offset-4 hover:underline"
                >
                  Ver rota →
                </a>
              </div>
            )}

            {task.prices && <PriceOffers prices={task.prices} />}

            <div className="flex flex-wrap gap-2">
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
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}

function secondaryLine(task: Task) {
  if (task.detail) {
    if (task.owner.kind === "person") {
      const p = personById(task.owner.person);
      const when = task.owner.since === "agora" ? "agora" : task.owner.since;
      return `${task.detail} · ${p.name} assumiu ${when}${task.owner.via ? ` ${task.owner.via}` : ""}`;
    }
    return task.detail;
  }
  return task.quote;
}

export function OwnerLabel({ task }: { task: Task }) {
  const owner = task.owner;
  return (
    <AnimatePresence mode="wait" initial={false}>
      {owner.kind === "person" ? (
        <motion.p
          key={`p-${owner.person}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.25, ease: easeOutSoft }}
          className="flex shrink-0 items-center gap-2 text-[14px] leading-5 font-medium text-ink"
        >
          <Initial letter={personById(owner.person).initial} size={24} tone="primary" />
          {personById(owner.person).name} cuida disso{owner.since === "agora" ? " · agora" : ""}
        </motion.p>
      ) : (
        <motion.p
          key={owner.kind}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.25, ease: easeOutSoft }}
          className="flex shrink-0 items-center gap-[6px] text-[14px] leading-5 font-medium text-pending"
        >
          <span className="size-2 shrink-0 rounded-full bg-pending" />
          {owner.kind === "group" ? "Perguntado no grupo" : "Sem responsável"}
        </motion.p>
      )}
    </AnimatePresence>
  );
}

/* ---------------------------------------------------------- "Pedir para quem?" */

type MenuChoice = { kind: "person"; id: PersonId } | { kind: "group" };
type MenuPerson = { id: PersonId; name: string; role: string; initial: string; openCount: number; hint?: string };

export function AskMenu({ taskId, label, withChevron = false }: { taskId: string; label: string; withChevron?: boolean }) {
  const { state, dispatch } = useAgente();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  const task = state.tasks.find((t) => t.id === taskId)!;
  const currentOwner = task.owner.kind === "person" ? task.owner.person : null;
  // While open, Maria takes it with "Eu cuido disso"; once owned, the menu offers everyone but the owner.
  // With the server on, the menu lists its caregivers (name, relation, what each took); otherwise the demo people.
  const live = useLiveMembers();
  const roster: MenuPerson[] = liveEnabled && live.members
    ? live.members.flatMap((m) => {
        const id = knownPersonId(m.caregiverId);
        return id ? [{ id, name: m.name, role: m.role, initial: m.name.charAt(0).toUpperCase(), openCount: m.openTasks.length }] : [];
      })
    : people.map((p) => ({ id: p.id, name: p.name, role: p.role, initial: p.initial, openCount: workload(state.tasks, p.id).open.length, hint: p.menuHint }));
  const options = roster.filter((p) => p.id !== currentOwner && (task.owner.kind !== "none" || p.id !== viewerId));
  const choices: MenuChoice[] = [...options.map((p) => ({ kind: "person" as const, id: p.id })), { kind: "group" }];

  useEffect(() => {
    if (!open) return;
    itemsRef.current[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  function choose(c: MenuChoice) {
    if (c.kind === "group") dispatch({ type: "askGroup", taskId });
    else dispatch({ type: "assign", taskId, person: c.id });
    setOpen(false);
  }

  function onMenuKey(e: React.KeyboardEvent) {
    const items = itemsRef.current.filter(Boolean) as HTMLButtonElement[];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(i + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(i - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <LineButton
        ref={buttonRef}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={open ? "border-ink-muted bg-[#F6F5F8]" : ""}
      >
        {label}
        {withChevron && <ChevronDown open={open} />}
      </LineButton>

      <AnimatePresence>
        {open && (
          <motion.div
            id={menuId}
            role="menu"
            aria-label="Pedir para quem?"
            onKeyDown={onMenuKey}
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -4 }}
            transition={{ duration: 0.2, ease: easeOutSoft }}
            style={{ transformOrigin: "top left" }}
            className="absolute top-[calc(100%+8px)] left-0 z-30 flex w-[340px] max-w-[calc(100vw-40px)] flex-col rounded-lg border border-rule bg-bg p-2 shadow-[#2B174729_0px_12px_32px]"
          >
            <p className="px-3 pt-[10px] pb-2 text-xs leading-[18px] font-medium text-ink-muted">Pedir para quem?</p>
            {choices.map((c, i) => {
              const isGroup = c.kind === "group";
              const p = !isGroup ? (roster.find((r) => r.id === c.id) ?? null) : null;
              const sub = p
                ? [p.openCount ? `${p.openCount} em aberto` : "Nada em aberto", p.hint].filter(Boolean).join(" · ")
                : "Quem responder primeiro fica responsável";
              return (
                <button
                  key={isGroup ? "group" : c.id}
                  ref={(el) => {
                    itemsRef.current[i] = el;
                  }}
                  role="menuitem"
                  type="button"
                  onClick={() => choose(c)}
                  className={`group flex cursor-pointer items-center gap-3 rounded-md px-3 py-[10px] text-left outline-none transition-colors duration-150 hover:bg-primary-soft focus-visible:bg-primary-soft ${
                    isGroup ? "rounded-t-none border-t border-rule" : ""
                  }`}
                >
                  {p ? (
                    <span className="flex size-[36px] shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm leading-[18px] font-black text-ink transition-colors duration-150 group-hover:bg-primary group-focus-visible:bg-primary">
                      {p.initial}
                    </span>
                  ) : (
                    <span className="flex size-[36px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-dashed border-primary-strong">
                      <PlusIcon size={18} color="#6A3FC1" width={2.5} />
                    </span>
                  )}
                  <span className="flex grow flex-col">
                    <span className="text-base leading-[22px] font-bold text-ink">
                      {p ? (p.role ? `${p.name} · ${p.role}` : p.name) : "Perguntar no grupo da família"}
                    </span>
                    <span className="text-xs leading-4 text-ink-muted">{sub}</span>
                  </span>
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
