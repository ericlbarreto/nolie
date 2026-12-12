import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { categoryStyle } from "../agente/category";
import { recadoPath, taskPath } from "../agente/home-cards";
import type { EscalationStep } from "../painel/data";
import { RESOLUTION_TEXT, type DiaryCategory, type DiaryEntry, type DiaryFilter, type QuedaEntry, type RecadoEntry, type StripDay } from "./model";

/* ----------------------------------------------------------------- colours */

/** Queda joins the three recado colours: red, the colour of a fall everywhere in the app. */
const QUEDA_STYLE = { dot: "bg-urgent", chip: "bg-urgent-soft text-urgent", bar: "bg-urgent" };
export const diaryStyle = (c: DiaryCategory) => (c === "Queda" ? QUEDA_STYLE : categoryStyle(c));
/** On the dark (selected) or red (fall now) day cell, the bar keeps its hue in a lighter tone. */
const ON_DARK: Record<DiaryCategory, string> = { Saúde: "bg-primary", Remédio: "bg-[#F0B45A]", Consulta: "bg-[#7FB0F0]", Queda: "bg-[#FF6B5E]" };

export function DiaryChip({ category, big = false }: { category: DiaryCategory; big?: boolean }) {
  const s = diaryStyle(category);
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full ${big ? "px-3 py-1 text-sm leading-[18px] font-semibold" : "px-2.5 py-[3px] text-[13px] leading-4 font-medium"} ${s.chip}`}>
      <span className={`size-1.5 rounded-full ${s.dot}`} aria-hidden />
      {category}
    </span>
  );
}

/* ----------------------------------------------------------------- filters */

const FILTER_LABEL: Record<DiaryFilter, string> = { Todos: "Todos", Saúde: "Saúde", Remédio: "Remédio", Consulta: "Consulta", Queda: "Quedas" };
const FILTERS: DiaryFilter[] = ["Todos", "Saúde", "Remédio", "Consulta", "Queda"];

/** What each category holds and what the agent does with it: only what the server does today. */
export const CATEGORY_HELP: Record<DiaryCategory, { what: string; does: string }> = {
  Saúde: { what: "Sintomas, dores e mal-estar que ele contar.", does: "Anota com dia e hora e conta quantas vezes se repetiu." },
  Remédio: { what: "Remédio acabando ou esquecido.", does: "Busca preços e farmácias perto e cria a tarefa de comprar." },
  Consulta: { what: "Consultas e exames: marcados ou para marcar.", does: "Põe na agenda e cria a tarefa de marcar quando falta." },
  Queda: { what: "Quedas que a pulseira detectou.", does: "Avisa a família em ordem e orienta ligar para o SAMU se ninguém responder." },
};

export function FilterChips({ value, counts, onChange }: { value: DiaryFilter; counts: Record<DiaryFilter, number>; onChange: (f: DiaryFilter) => void }) {
  const [help, setHelp] = useState(false);
  return (
    <div className="relative flex flex-wrap items-center justify-between gap-3">
      <div role="radiogroup" aria-label="Filtrar por categoria" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const on = f === value;
          const s = f === "Todos" ? null : diaryStyle(f);
          const tone = on ? (f === "Todos" ? "bg-ink text-white" : f === "Queda" ? "bg-urgent text-white" : `${s!.chip} ring-2 ring-current/40`) : f === "Todos" ? "bg-paper text-ink hover:bg-rule" : `${s!.chip} hover:brightness-95`;
          return (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(f)}
              className={`flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-2 text-sm leading-[18px] font-medium transition ${tone}`}
            >
              {s && <span className={`size-2 rounded-full ${on && f === "Queda" ? "bg-white" : s.dot}`} aria-hidden />}
              {FILTER_LABEL[f]}
              <span className={`text-[13px] font-semibold ${on && (f === "Todos" || f === "Queda") ? "text-white/80" : "opacity-70"}`}>{counts[f]}</span>
            </button>
          );
        })}
      </div>
      <button type="button" aria-expanded={help} onClick={() => setHelp((h) => !h)} className="flex cursor-pointer items-center gap-1.5 text-sm leading-5 font-medium text-primary-strong hover:underline">
        <span className="flex size-5 items-center justify-center rounded-full border-[1.5px] border-primary-strong text-[12px] font-bold">?</span>
        O que é cada categoria
      </button>
      <AnimatePresence>
        {help && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: easeOutSoft }}
            className="absolute top-full right-0 z-30 mt-2 flex w-[min(460px,calc(100vw-40px))] flex-col gap-1 rounded-xl border border-rule bg-white p-4 shadow-[0_16px_40px_rgba(29,23,41,0.14)]"
          >
            <p className="pb-1 text-[13px] leading-[18px] text-ink-muted">O agente separa sozinho pelo que o Seu José falou. As quedas vêm da pulseira.</p>
            {(Object.keys(CATEGORY_HELP) as DiaryCategory[]).map((c) => (
              <div key={c} className="flex flex-col gap-1 border-t border-rule py-2.5">
                <DiaryChip category={c} />
                <p className="text-sm leading-5 text-ink">{CATEGORY_HELP[c].what}</p>
                <p className="text-[13px] leading-[18px] text-ink-muted">✦ {CATEGORY_HELP[c].does}</p>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* -------------------------------------------------------------- week strip */

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden>
      <path d={dir === "left" ? "M12 5l-5 5 5 5" : "M8 5l5 5-5 5"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function WeekStrip(p: { days: StripDay[]; selected: string; range: string; caption: string; canNext: boolean; onPrev: () => void; onNext: () => void; onSelect: (date: string) => void }) {
  return (
    <section aria-label="Semana" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <button type="button" aria-label="Semana anterior" onClick={p.onPrev} className="flex size-8 cursor-pointer items-center justify-center rounded-lg border border-rule text-ink hover:bg-paper">
            <Chevron dir="left" />
          </button>
          <span className="text-base leading-[22px] font-semibold text-ink">{p.range}</span>
          <button type="button" aria-label="Próxima semana" disabled={!p.canNext} onClick={p.onNext} className="flex size-8 cursor-pointer items-center justify-center rounded-lg border border-rule text-ink hover:bg-paper disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent">
            <Chevron dir="right" />
          </button>
        </div>
        <span className="text-[13px] leading-4 text-ink-muted">{p.caption}</span>
      </div>
      <div className="-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-1 md:mx-0 md:px-0">
        {p.days.map((d) => (
          <DayCell key={d.date} day={d} selected={d.date === p.selected} onSelect={() => p.onSelect(d.date)} />
        ))}
      </div>
    </section>
  );
}

function DayCell({ day, selected, onSelect }: { day: StripDay; selected: boolean; onSelect: () => void }) {
  const red = day.openQueda;
  const dark = selected && !red;
  const box = red
    ? "border-urgent bg-urgent shadow-[0_8px_24px_rgba(196,40,28,0.35)]"
    : dark
      ? "border-ink bg-ink"
      : day.hasQueda
        ? "border-[#F2B8B2] bg-white hover:bg-paper"
        : "border-rule bg-white hover:bg-paper";
  const onColor = red || dark;
  const tag = red ? (
    <span className="flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[12px] leading-4 font-bold text-urgent">
      <span className="dot-ping relative flex size-1.5 rounded-full bg-urgent text-urgent" /> {day.today ? "Agora" : "Em aberto"}
    </span>
  ) : day.hasQueda ? (
    <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] leading-4 font-semibold ${dark ? "bg-[#3A1E24] text-[#FF8A7F]" : "bg-urgent-soft text-urgent"}`}>
      <span className={`size-1.5 rounded-full ${dark ? "bg-[#FF6B5E]" : "bg-urgent"}`} /> Queda
    </span>
  ) : day.today ? (
    <span className={`text-[12px] leading-4 font-semibold ${dark ? "text-primary" : "text-primary-strong"}`}>Hoje</span>
  ) : null;
  const total = day.segments.reduce((n, s) => n + s.count, 0);
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`${day.label}: ${day.count} ${day.unit}${day.openQueda ? ", queda acontecendo agora" : day.hasQueda ? ", teve queda" : ""}`}
      onClick={onSelect}
      className={`flex min-w-[132px] flex-1 cursor-pointer flex-col gap-2.5 rounded-xl border px-4 py-3.5 text-left transition-colors ${box}`}
    >
      <span className="flex h-5 items-center justify-between gap-2">
        <span className={`text-[12px] leading-4 font-semibold tracking-[0.06em] ${red ? "text-[#FFE1DD]" : dark ? "text-[#C9C4D3]" : "text-[#8E879B]"}`}>{day.label}</span>
        {tag}
      </span>
      <span className="flex items-baseline gap-1.5">
        <span className={`text-[32px] leading-[34px] font-semibold tracking-[-0.02em] ${onColor ? "text-white" : day.count ? "text-ink" : "text-[#B5AFC0]"}`}>{day.count}</span>
        <span className={`text-[13px] leading-4 ${red ? "text-[#FFE1DD]" : dark ? "text-[#C9C4D3]" : "text-[#8E879B]"}`}>{day.unit}</span>
      </span>
      {total ? (
        <span className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
          {day.segments.map((s) => (
            <span key={s.category} style={{ flex: s.count }} className={red && s.category === "Queda" ? "bg-[#5E0E07]" : onColor ? (red ? "bg-white/90" : ON_DARK[s.category]) : diaryStyle(s.category).bar} />
          ))}
        </span>
      ) : (
        <span className={`h-1.5 rounded-full ${onColor ? "bg-white/15" : "bg-[#F0EDF4]"}`} />
      )}
      <span className={`truncate text-[13px] leading-4 ${red ? "font-semibold text-white" : day.highlight.startsWith("Queda") ? (dark ? "text-[#FF8A7F]" : "text-urgent") : dark ? "text-[#E6E2EC]" : day.count ? "text-ink-muted" : "text-[#8E879B]"}`}>
        {day.highlight}
      </span>
    </button>
  );
}

/* ---------------------------------------------------------------- the day */

export type DayView = "lista" | "linha";

export function ViewToggle({ value, onChange }: { value: DayView; onChange: (v: DayView) => void }) {
  const reduce = useReducedMotion();
  const opt = (v: DayView, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={value === v}
      onClick={() => onChange(v)}
      className={`relative cursor-pointer rounded-lg px-3 py-1.5 text-[13px] leading-4 transition-colors duration-200 ${value === v ? "font-semibold text-ink" : "font-medium text-ink-muted hover:text-ink"}`}
    >
      {value === v && (
        <motion.span
          layoutId="day-view-pill"
          className="absolute inset-0 rounded-lg bg-white shadow-[0_1px_2px_rgba(29,23,41,0.08)]"
          transition={{ duration: reduce ? 0 : 0.35, ease: easeOutSoft }}
        />
      )}
      <span className="relative">{label}</span>
    </button>
  );
  return (
    <div role="radiogroup" aria-label="Como ver o dia" className="flex gap-0.5 rounded-[10px] bg-[#F0EDF4] p-[3px]">
      {opt("lista", "Lista")}
      {opt("linha", "Linha do tempo")}
    </div>
  );
}

/** Animates its own height when the content inside grows or shrinks, so swapping a long list for a short view glides. */
export function AutoHeight({ children }: { children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const inner = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | "auto">("auto");
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setH(entry!.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <motion.div
      initial={false}
      animate={{ height: h }}
      transition={{ duration: reduce ? 0 : 0.4, ease: easeOutSoft }}
      className="overflow-hidden"
    >
      <div ref={inner}>{children}</div>
    </motion.div>
  );
}

function Time({ entry }: { entry: DiaryEntry }) {
  const now = entry.kind === "queda" && entry.open && Date.now() - Date.parse(entry.at) <= 6 * 3_600_000;
  return (
    <div className="flex w-12 shrink-0 flex-col gap-0.5 pt-[18px] md:w-14">
      <span className={`text-[15px] leading-[22px] font-semibold ${now ? "font-bold text-urgent" : "text-ink"}`}>{entry.time}</span>
      {now && <span className="text-[12px] leading-4 font-semibold text-urgent">agora</span>}
    </div>
  );
}

const STATUS_LINE: Record<RecadoEntry["status"], string> = {
  recorded: "Só registro, não precisa de ninguém.",
  waiting: "Esperando alguém da família conferir.",
  working: "O agente ainda está fazendo.",
  done: "Feito pelo agente.",
  failed: "Uma etapa não deu certo.",
  rejected: "Corrigido pela família.",
};

function RecadoFooter({ e, onClaim }: { e: RecadoEntry; onClaim?: (taskId: string) => void }) {
  const o = e.owner;
  if (o && e.taskId) {
    if (o.kind === "none" || o.kind === "group")
      return (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F0DCC0] bg-pending-soft px-5 py-3">
          <span className="flex items-center gap-2 text-sm leading-5 font-semibold text-pending">
            <span className="size-2 rounded-full bg-pending" aria-hidden />
            {o.kind === "group" ? "Perguntado à família, ninguém respondeu ainda" : "Ninguém assumiu ainda"}
          </span>
          <span className="flex items-center gap-3">
            {onClaim && (
              <button type="button" onClick={() => onClaim(e.taskId!)} className="cursor-pointer rounded-lg bg-ink px-3.5 py-2 text-[13px] leading-4 font-semibold text-white hover:bg-[#2C2440]">
                Eu cuido
              </button>
            )}
            <Link to={taskPath(e.taskId)} className="text-sm leading-5 font-semibold text-primary-strong hover:underline">
              Pedir para alguém
            </Link>
          </span>
        </div>
      );
    const who = o.kind === "person" ? o.name : o.name;
    return (
      <div className="flex items-center justify-between gap-3 border-t border-rule px-5 py-3">
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-[13px] font-semibold text-ink">{who.slice(0, 1) || "?"}</span>
          <span className="text-[15px] leading-5 font-medium text-ink">{o.kind === "done" ? `${who} fez` : `${who} cuida disso`}</span>
          <span className="text-[13px] leading-4 text-ink-muted">{o.kind === "done" ? `às ${o.at}` : `assumiu às ${o.since}`}</span>
        </span>
        {o.kind === "person" && (
          <Link to={taskPath(e.taskId)} className="text-sm leading-5 font-semibold text-primary-strong hover:underline">
            Trocar
          </Link>
        )}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3 border-t border-rule px-5 py-3">
      {e.googleLink ? (
        <>
          <span className="text-[15px] leading-5 text-ink">Evento no Google Agenda</span>
          <a href={e.googleLink} target="_blank" rel="noreferrer" className="text-sm leading-5 font-semibold text-primary-strong hover:underline">
            Abrir evento ↗
          </a>
        </>
      ) : (
        <span className={`text-[13px] leading-[18px] ${e.status === "waiting" || e.status === "failed" ? "font-semibold text-pending" : "text-ink-muted"}`}>{STATUS_LINE[e.status]}</span>
      )}
    </div>
  );
}

function RecadoCard({ e, onClaim }: { e: RecadoEntry; onClaim?: (taskId: string) => void }) {
  return (
    <article className={`flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white ${e.urgent ? "border-[#E6A79F]" : "border-rule"}`}>
      {/* Always the recado page (the agent scene); its task, owner and pharmacies are one click away there, under "Tarefa criada". */}
      <Link to={recadoPath(e.id)} className="group flex flex-col gap-2.5 px-5 py-[18px] transition-colors hover:bg-[#FCFBFD]">
        <span className="flex flex-wrap items-center gap-2">
          <DiaryChip category={e.category} />
          {e.urgent && <span className="rounded-full bg-urgent-soft px-2.5 py-[3px] text-[13px] leading-4 font-medium text-urgent">Urgente</span>}
          <span className="ml-auto text-[12px] leading-4 font-medium whitespace-nowrap text-ink-muted transition-colors group-hover:text-primary-strong">Ver detalhes →</span>
        </span>
        <span className="text-[20px] leading-7 font-medium text-ink">“{e.quote.replace(/^"|"$/g, "")}”</span>
        <span className="text-sm leading-5 text-ink-muted">✦ {e.action}</span>
      </Link>
      <RecadoFooter e={e} onClaim={onClaim} />
    </article>
  );
}

const STEP_DOT: Record<EscalationStep["state"], string> = {
  done: "bg-primary",
  current: "bg-urgent shadow-[0_0_0_4px_rgba(196,40,28,0.2)]",
  next: "border-2 border-[#B5AFC0] bg-white",
};

/** "Falso alarme" etc. and the steps of a fall, open (full red, actions) or closed (light highlight, outcome). */
function QuedaCard({ e, ago, onAck, onFalseAlarm, busy }: { e: QuedaEntry; ago: string; onAck?: () => void; onFalseAlarm?: () => void; busy?: boolean }) {
  // An incident the server still holds open hours later is "em aberto", not "acontecendo agora".
  const stale = Date.now() - Date.parse(e.at) > 6 * 3_600_000;
  if (e.open)
    return (
      <article className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border-[3px] border-urgent bg-white shadow-[0_10px_30px_rgba(196,40,28,0.18)]" aria-live="polite">
        <div className="flex items-center justify-between gap-3 bg-urgent px-5 py-2.5">
          <span className="flex items-center gap-2.5 text-sm leading-[18px] font-bold tracking-[0.02em] text-white">
            <span className="dot-ping relative flex size-2.5 rounded-full bg-white text-white" /> {e.title.toUpperCase()} {stale ? "AINDA EM ABERTO" : "ACONTECENDO AGORA"}
          </span>
          <span className="text-sm leading-[18px] font-medium text-[#FFE1DD]">{ago}</span>
        </div>
        <div className="flex flex-col gap-4 p-5 md:flex-row md:items-center md:gap-6">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h3 className="text-2xl leading-[30px] font-semibold tracking-[-0.015em] text-ink">{e.title}</h3>
            <p className="text-[15px] leading-[22px] text-ink-muted">{e.description}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {onAck && (
              <button type="button" disabled={busy} onClick={onAck} className="cursor-pointer rounded-lg bg-urgent px-[18px] py-[11px] text-sm leading-[18px] font-semibold text-white hover:bg-[#B02318] disabled:opacity-60">
                Estou indo
              </button>
            )}
            <Link to={`/alerta/${e.id}`} className="rounded-lg bg-ink px-[18px] py-[11px] text-sm leading-[18px] font-semibold text-white hover:bg-[#2C2440]">
              Ver detalhes
            </Link>
            {onFalseAlarm && (
              <button type="button" disabled={busy} onClick={onFalseAlarm} className="cursor-pointer rounded-lg border border-rule px-[18px] py-[11px] text-sm leading-[18px] font-semibold text-ink hover:bg-paper disabled:opacity-60">
                Falso alarme
              </button>
            )}
          </div>
        </div>
        {e.steps.length > 0 && (
          <ol className="m-0 flex list-none flex-col gap-3 border-t border-[#F6D3CF] bg-[#FFF8F7] p-5 md:flex-row md:gap-0">
            {e.steps.map((s, i) => {
              const [when, ...rest] = s.title.split(" · ");
              const last = i === e.steps.length - 1;
              return (
                <li key={s.id} className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="hidden items-center md:flex">
                    <span className={`size-2.5 shrink-0 rounded-full ${STEP_DOT[s.state]}`} />
                    {!last && <span className={`h-0 flex-1 border-t-2 ${s.state === "done" ? "border-primary" : "border-dashed border-[#D9D4E1]"}`} />}
                  </span>
                  <span className={`text-[13px] leading-4 font-semibold ${s.state === "current" ? "text-urgent" : s.state === "next" ? "text-[#8E879B]" : "text-ink"}`}>{when}</span>
                  <span className={`pr-3 text-[13px] leading-4 ${s.state === "next" ? "text-[#8E879B]" : "text-ink"}`}>{rest.join(" · ")}</span>
                </li>
              );
            })}
          </ol>
        )}
      </article>
    );
  return (
    <article className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#F2B8B2] bg-white">
      <Link to={`/alerta/${e.id}`} className="group flex flex-col gap-2.5 px-5 py-[18px] transition-colors hover:bg-[#FCFBFD]">
        <span className="flex flex-wrap items-center gap-2">
          <DiaryChip category="Queda" />
          {e.resolution && (
            <span className={`rounded-full px-2.5 py-[3px] text-[13px] leading-4 font-medium ${e.resolution === "false_alarm" ? "bg-paper text-ink-muted" : "bg-resolved-soft text-resolved"}`}>{RESOLUTION_TEXT[e.resolution]}</span>
          )}
          <span className="ml-auto text-[12px] leading-4 font-medium whitespace-nowrap text-ink-muted transition-colors group-hover:text-primary-strong">Ver detalhes →</span>
        </span>
        <h3 className="text-[20px] leading-7 font-medium text-ink">{e.title} às {e.time}</h3>
        {e.note && <p className="text-sm leading-5 text-ink-muted">“{e.note}”</p>}
      </Link>
      <div className="flex items-center gap-3 border-t border-[#F6E3E0] bg-paper px-5 py-3">
        <span className="text-sm leading-5 text-ink">{e.resolvedBy ? `${e.resolvedBy} encerrou o alerta` : "Alerta encerrado"}</span>
      </div>
    </article>
  );
}

export function DayList(p: { entries: DiaryEntry[]; empty: string; ago: (iso: string) => string; onClaim?: (taskId: string) => void; onAck?: (id: string) => void; onFalseAlarm?: (id: string) => void; busy?: boolean }) {
  const reduce = useReducedMotion();
  if (p.entries.length === 0) return <p className="text-sm leading-[22px] text-ink-muted">{p.empty}</p>;
  return (
    <ol className="m-0 flex list-none flex-col gap-4 p-0">
      {p.entries.map((e, i) => (
        <motion.li
          key={e.id}
          initial={reduce ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: easeOutSoft, delay: reduce ? 0 : Math.min(i, 6) * 0.04 }}
          className="flex gap-3 md:gap-6"
        >
          <Time entry={e} />
          {e.kind === "recado" ? (
            <RecadoCard e={e} onClaim={p.onClaim} />
          ) : (
            <QuedaCard
              e={e}
              ago={p.ago(e.at)}
              busy={p.busy}
              onAck={p.onAck && !e.acked ? () => p.onAck!(e.id) : undefined}
              onFalseAlarm={p.onFalseAlarm ? () => p.onFalseAlarm!(e.id) : undefined}
            />
          )}
        </motion.li>
      ))}
    </ol>
  );
}
