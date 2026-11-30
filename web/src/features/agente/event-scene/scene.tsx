import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiPost, CAREGIVER_ID, PERSON_ID } from "../../../lib/api";
import { easeOutSoft } from "../../../components/motion";
import { LaneBody } from "./lane-bodies";
import {
  agentLine, formatSeconds, highlights, laneStateAt, lanesOf, originOf, splitHighlights, toneOf, totalMs, variantOf,
  type Lane, type LaneState, type SceneDetail, type Tone, type Variant,
} from "./model";
import { usePlayback } from "./use-playback";

/**
 * "Agente em ação": the detail of one message as the agent's run. The phrase he said, the agent pill, the lanes that run
 * side by side (or 1-2-3), the step they converge into and a closing block. "Rodar animação" replays the recorded run.
 * Same piece for the six layouts; the tone changes (lilac, red for an emergency, amber for pain and doubt).
 */

const TONE: Record<Tone, { ring: string; soft: string; pill: string; mark: string; line: string }> = {
  lilac: { ring: "border-primary", soft: "bg-primary-soft", pill: "bg-ink", mark: "bg-primary-soft text-primary-strong", line: "#B79CF0" },
  red: { ring: "border-urgent", soft: "bg-urgent-soft", pill: "bg-urgent", mark: "bg-urgent-soft text-urgent", line: "#C4281C" },
  amber: { ring: "border-[#E5A93A]", soft: "bg-pending-soft", pill: "bg-[#8A5200]", mark: "bg-pending-soft text-pending", line: "#E5A93A" },
};

const STATE_CHIP: Record<LaneState, { text: string; cls: string }> = {
  queued: { text: "na fila", cls: "bg-[#F2F1F4] text-ink-muted" },
  working: { text: "trabalhando", cls: "bg-primary-soft text-primary-strong" },
  waiting: { text: "aguarda você", cls: "bg-pending-soft text-pending" },
  done: { text: "feito", cls: "bg-[#F2F1F4] text-ink-muted" },
  failed: { text: "falhou", cls: "bg-urgent-soft text-urgent" },
};

function Phrase({ d, tone }: { d: SceneDetail; tone: Tone }) {
  const text = d.transcript ?? d.quote ?? "";
  return (
    <p className="font-serif text-[20px] leading-7 text-ink italic md:text-[28px] md:leading-9">
      “{splitHighlights(text, highlights(d)).map((p, i) => p.mark ? <mark key={i} className={`rounded-[6px] px-1 not-italic ${TONE[tone].mark}`}><i>{p.text}</i></mark> : <span key={i}>{p.text}</span>)}”
    </p>
  );
}

/** The agent pill. It breathes while something runs. */
function AgentPill({ v, running, tone, line }: { v: Variant; running: boolean; tone: Tone; line?: string }) {
  const reduce = useReducedMotion();
  return (
    <div className="flex justify-center">
      <motion.div
        className={`flex items-center gap-3 rounded-full ${TONE[tone].pill} py-2 pr-6 pl-2 text-white`}
        animate={running && !reduce ? { boxShadow: ["0 0 0 0 rgba(183,156,240,0.45)", "0 0 0 12px rgba(183,156,240,0)"] } : { boxShadow: "0 0 0 0 rgba(0,0,0,0)" }}
        transition={running ? { duration: 1.6, repeat: Infinity, ease: "easeOut" } : { duration: 0.2 }}
      >
        <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-primary"><span className="size-3 rounded-full bg-ink" /></span>
        <span className="flex flex-col">
          <span className="text-[16px] leading-5 font-semibold">Agente da Nolie</span>
          <span className="text-[13px] leading-4 text-white/80" aria-live="polite">{line ?? agentLine(v, running)}</span>
        </span>
      </motion.div>
    </div>
  );
}

/** On a phone the lanes stack: a short vertical line links the blocks instead of the fan-out. */
function PhoneLine({ lit, color }: { lit: boolean; color: string }) {
  return (
    <div aria-hidden className="flex justify-center md:hidden">
      <div className="h-5 w-[2px] rounded-full transition-colors duration-500" style={{ background: lit ? color : "#E6E2EC" }} />
    </div>
  );
}

/** While the message and its steps load: the shape of the scene, with a soft shimmer. */
export function SceneSkeleton() {
  const bar = "rounded-full bg-[#EFEDF2] scene-shimmer";
  return (
    <div role="status" aria-label="Carregando o que o agente fez" className="flex flex-col gap-5 rounded-[20px] border border-rule bg-white p-4 md:p-8">
      <div className="flex flex-col-reverse gap-4 md:flex-row md:justify-between">
        <div className="flex flex-1 flex-col gap-3"><div className={`${bar} h-3 w-32`} /><div className={`${bar} h-7 w-full max-w-[520px]`} /><div className={`${bar} h-7 w-2/3 max-w-[360px]`} /></div>
        <div className="flex flex-col gap-2 md:items-end"><div className={`${bar} h-9 w-40`} /><div className={`${bar} h-10 w-28`} /></div>
      </div>
      <div className="flex justify-center"><div className={`${bar} h-14 w-64`} /></div>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`flex flex-col gap-3 rounded-[16px] border-2 border-rule p-4 ${i === 2 ? "md:col-span-2 lg:col-span-1" : ""}`}>
            <div className={`${bar} h-4 w-1/2`} /><div className={`${bar} h-1 w-full`} />
            {[0, 1, 2].map((k) => <div key={k} className="h-9 rounded-[10px] bg-[#F4F3F6] scene-shimmer" />)}
          </div>
        ))}
      </div>
      <div className="h-24 rounded-[16px] border-2 border-rule bg-white" />
    </div>
  );
}

/**
 * The lines from the agent to each lane (`open`) or from the lanes into the converge step (`close`), as plain boxes so they
 * stay crisp at any width. A lane's line lights up (grows in) when it starts; on `close`, when it is done.
 */
function Connector({ count, lit, kind, color }: { count: number; lit: boolean[]; kind: "open" | "close"; color: string }) {
  const reduce = useReducedMotion();
  if (count === 0) return null;
  const xs = Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * 100);
  const on = kind === "close" ? "#2F7D4F" : color;
  const any = lit.some(Boolean);
  const grow = { duration: reduce ? 0 : 0.45, ease: easeOutSoft };
  return (
    <div aria-hidden className="relative hidden h-6 md:block">
      {/* trunk: from the agent down (open) or into the converge step (close) */}
      <div className={`absolute left-1/2 w-[2px] -translate-x-1/2 bg-rule ${kind === "open" ? "top-0" : "bottom-0"} h-3`} />
      <motion.div className={`absolute left-1/2 w-[2px] -translate-x-1/2 ${kind === "open" ? "top-0 origin-top" : "bottom-0 origin-bottom"} h-3`} style={{ background: on }} initial={false} animate={{ scaleY: any ? 1 : 0 }} transition={grow} />
      {/* the bar across */}
      <div className="absolute top-3 h-[2px] -translate-y-1/2 bg-rule" style={{ left: `${xs[0]}%`, right: `${100 - xs[xs.length - 1]!}%` }} />
      {xs.map((x, i) => {
        const left = Math.min(x, 50), width = Math.abs(50 - x);
        return (
          <div key={i}>
            <motion.div className="absolute top-3 h-[2px] -translate-y-1/2" style={{ left: `${left}%`, width: `${width}%`, background: on, transformOrigin: x < 50 ? "right" : "left" }} initial={false} animate={{ scaleX: lit[i] ? 1 : 0 }} transition={grow} />
            <div className={`absolute w-[2px] -translate-x-1/2 bg-rule ${kind === "open" ? "bottom-0" : "top-0"} h-3`} style={{ left: `${x}%` }} />
            <motion.div className={`absolute w-[2px] -translate-x-1/2 ${kind === "open" ? "bottom-0 origin-top" : "top-0 origin-top"} h-3`} style={{ left: `${x}%`, background: on }} initial={false} animate={{ scaleY: lit[i] ? 1 : 0 }} transition={{ ...grow, delay: reduce ? 0 : 0.15 }} />
          </div>
        );
      })}
    </div>
  );
}

function LaneCard({ lane, state, progress, index, sequential, detail, tone }: { lane: Lane; state: LaneState; progress: number; index: number; sequential: boolean; detail: SceneDetail; tone: Tone }) {
  const reduce = useReducedMotion();
  const chip = STATE_CHIP[state];
  const border = state === "working" ? TONE[tone].ring : state === "waiting" ? "border-dashed border-[#E5A93A]" : state === "failed" ? "border-urgent" : state === "done" ? "border-[#D6E9DC]" : "border-rule";
  const bar = state === "done" ? "bg-resolved" : state === "failed" ? "bg-urgent" : state === "waiting" ? "bg-[#E5A93A]" : "bg-primary";
  return (
    <motion.article
      layout
      aria-label={`${lane.label}: ${chip.text}`}
      className={`relative flex min-w-0 flex-col gap-3 rounded-[16px] border-2 bg-white p-4 transition-colors duration-300 ${border} ${state === "queued" ? "opacity-70" : ""}`}
      animate={state === "working" && !reduce ? { boxShadow: ["0 0 0 0 rgba(183,156,240,0.35)", "0 0 0 8px rgba(183,156,240,0)"] } : { boxShadow: "0 0 0 0 rgba(0,0,0,0)" }}
      transition={state === "working" ? { duration: 1.4, repeat: Infinity } : { duration: 0.2 }}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[15px] leading-5 font-semibold text-ink">{sequential && <span className="mr-1 text-ink-muted">{index + 1}</span>}{lane.label}</h3>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={chip.text} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.2 }} className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs leading-[18px] font-medium ${chip.cls}`}>{chip.text}</motion.span>
        </AnimatePresence>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-[#F2F1F4]">
        {/* Width set straight from the clock (it changes every frame); only the colour eases. */}
        <div className={`h-full rounded-full transition-colors duration-300 ${bar}`} style={{ width: `${Math.round((state === "queued" ? 0 : state === "waiting" ? 1 : progress) * 100)}%` }} />
      </div>
      <LaneBody lane={lane} state={state} detail={detail} />
    </motion.article>
  );
}

/** The step the lanes converge into (the WhatsApp to the family), with who got it. */
function ConvergeCard({ lane, state }: { lane: Lane; state: LaneState }) {
  const res = (lane.result ?? {}) as { recipients?: Array<{ name: string; status: string }>; messages?: Array<{ name: string; text: string; status: string }> };
  const textOf = (name: string) => res.messages?.find((m) => m.name === name)?.text ?? null;
  const recipients = res.recipients ?? [];
  const clip = (t: string) => (t.length > 260 ? `${t.slice(0, 258).trimEnd()}…` : t);
  const chip = STATE_CHIP[state];
  return (
    <motion.article layout className={`flex flex-col gap-3 rounded-[16px] border-2 bg-white p-4 ${state === "done" ? "border-[#D6E9DC]" : state === "working" ? "border-primary" : "border-rule"}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[15px] leading-5 font-semibold text-ink">{lane.kind === "checker_request" ? "Pedir a conferência" : "Avisar a família no WhatsApp"} <span className="hidden font-normal text-ink-muted md:inline">· junta tudo numa mensagem só</span></h3>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs leading-[18px] font-medium ${chip.cls}`}>{chip.text}</span>
      </div>
      {state === "done" && recipients.length > 0 && (
        <div className="grid gap-2 md:grid-cols-2">
          {recipients.map((r, i) => (
            <motion.div key={r.name} initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: i * 0.12, duration: 0.35, ease: easeOutSoft }}
              className="rounded-[12px] bg-[#E7F6EC] px-3 py-2 text-[13px] leading-5 text-ink">
              <span className="block text-xs font-medium text-resolved">Para {r.name}</span>
              <span className="whitespace-pre-line [overflow-wrap:anywhere]">{clip((textOf(r.name) ?? (lane.summary && !/^Para /.test(lane.summary) ? lane.summary : "Resumo do que o agente fez.")).replace(/[*_]/g, ""))}</span>
              <span className="mt-1 block text-right text-[11px] text-ink-muted">{r.status === "failed" ? "não entregue" : "✓✓"}</span>
            </motion.div>
          ))}
        </div>
      )}
      {state === "failed" && <p className="text-[13px] text-urgent">{lane.error ?? "A mensagem não saiu."}</p>}
    </motion.article>
  );
}

/** "Não tenho certeza do que isso quer dizer": the readings, each with its plan, and "Confirmar e fazer". */
function InterpretCard({ d }: { d: SceneDetail }) {
  const qc = useQueryClient();
  const [choice, setChoice] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (option: string) => apiPost(`/api/persons/${PERSON_ID}/messages/${encodeURIComponent(d.id)}/interpret`, { caregiver_id: CAREGIVER_ID, option }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["voice"] }),
  });
  const options = d.interpretations ?? [];
  const chosen = options.find((o) => o.id === choice);
  return (
    <section aria-labelledby="interp-title" className="flex flex-col gap-4 rounded-[16px] border-2 border-ink bg-white p-5">
      <div className="flex gap-3">
        <span aria-hidden className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-ink"><span className="size-2.5 rounded-full bg-primary" /></span>
        <div>
          <h2 id="interp-title" className="text-[17px] leading-6 font-semibold text-ink">Não tenho certeza do que isso quer dizer.</h2>
          <p className="text-[14px] leading-5 text-ink-muted">Antes de fazer qualquer coisa, preciso que você me diga o que aconteceu.</p>
        </div>
      </div>
      <div role="radiogroup" aria-label="O que ele quis dizer" className="grid gap-2 sm:grid-cols-3">
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={choice === o.id} onClick={() => setChoice(o.id)}
            className={`flex cursor-pointer flex-col gap-1 rounded-[12px] border-2 p-3 text-left transition-colors ${choice === o.id ? "border-ink bg-[#F8F7FA]" : "border-rule hover:border-ink-muted"}`}>
            <span className="text-[14px] leading-5 font-semibold text-ink">{o.title}</span>
            <span className="text-[13px] leading-5 text-ink-muted">{o.sub}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!choice || send.isPending} onClick={() => choice && send.mutate(choice)} className="cursor-pointer rounded-full bg-ink px-5 py-2.5 text-[14px] leading-5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-40">
          {send.isPending ? "Enviando…" : chosen?.kind === "nothing" ? "Descartar" : "Confirmar e fazer"}
        </button>
        {send.isError && <span role="alert" className="text-[13px] text-urgent">Não consegui enviar. Tente de novo.</span>}
      </div>
      {chosen && chosen.steps.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-rule pt-3">
          <p className="text-xs font-medium text-ink-muted">O que o agente vai fazer</p>
          {chosen.steps.map((s, i) => (
            <motion.div key={s.title} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.06 }} className="flex items-center gap-3 rounded-[10px] border border-dashed border-[#E5A93A] px-3 py-2">
              <span className="text-xs text-ink-muted">{i + 1}</span>
              <span className="flex flex-col"><span className="text-[14px] leading-5 font-medium text-ink">{s.title}</span><span className="text-xs text-ink-muted">{s.sub}</span></span>
              <span className="ml-auto rounded-full bg-pending-soft px-2 py-0.5 text-[11px] text-pending">aguarda você</span>
            </motion.div>
          ))}
        </div>
      )}
    </section>
  );
}

/** "Quem leva?" on an appointment: the caregiver who takes him (or declines). */
function CompanionRow({ d }: { d: SceneDetail }) {
  const qc = useQueryClient();
  const send = useMutation({
    mutationFn: (answer: "yes" | "no") => apiPost(`/api/persons/${PERSON_ID}/messages/${encodeURIComponent(d.id)}/companion`, { caregiver_id: CAREGIVER_ID, answer }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["voice"] }),
  });
  if (d.companion) return <p className="text-[14px] leading-5 text-ink">✓ <b>{d.companion.name}</b> leva o Seu José.</p>;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[12px] bg-[#F8F7FA] px-4 py-3">
      <span className="text-[14px] leading-5 text-ink">Quem leva?</span>
      <button type="button" disabled={send.isPending} onClick={() => send.mutate("yes")} className="cursor-pointer rounded-full bg-ink px-4 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">Eu levo</button>
      <button type="button" disabled={send.isPending} onClick={() => send.mutate("no")} className="cursor-pointer rounded-full border border-rule px-4 py-1.5 text-[13px] font-medium text-ink disabled:opacity-50">Não posso</button>
      {send.isError && <span role="alert" className="text-[13px] text-urgent">Não consegui salvar.</span>}
    </div>
  );
}

function closingText(v: Variant, d: SceneDetail, total: number | null): { title: string; sub: string } {
  const secs = total !== null ? formatSeconds(total) : null;
  // Say only what happened: a failure, or a message that went to nobody.
  if (d.plan.steps.some((x) => x.status === "failed")) return { title: "Um passo não deu certo.", sub: "Veja qual no passo a passo técnico e tente de novo." };
  if (v === "socorro" && !d.incident) return { title: "Registrado como urgente.", sub: "Se a pulseira pediu ajuda, o alerta e quem foi chamado aparecem no Painel." };
  if (v !== "socorro" && !d.plan.steps.some((x) => x.kind === "whatsapp" && x.status === "done")) return { title: "Registrado.", sub: "Fica no histórico, com as palavras dele, para a família e o médico." };
  if (v === "socorro") {
    const answered = d.incident?.calls.find((c) => /answer|atend|confirm/i.test(c.status));
    return answered ? { title: `${answered.name} atendeu e está indo até o Seu José.`, sub: "Fique com o celular por perto." } : { title: "A família está sendo chamada.", sub: "Se for grave, não espere: ligue 192." };
  }
  if (v === "dor") return d.call_reason ? { title: "A família foi avisada.", sub: d.call_reason === "yes" ? "Ele pediu que chamassem alguém." : "Ele não respondeu em 1 minuto." } : { title: "Registrado para a família.", sub: "Ele não quis que chamassem ninguém." };
  if (v === "faltou-hora") return { title: "Faltou a hora. A Nolie perguntou e completou.", sub: d.ask?.answer ? `Ele respondeu “${d.ask.answer}”.` : "" };
  if (v === "consulta") {
    const cal = d.plan.steps.find((x) => x.kind === "calendar")?.result as { reminders?: unknown[] } | undefined;
    const google = d.plan.steps.some((x) => x.kind === "google_calendar" && x.status === "done");
    return { title: `Consulta na agenda${secs ? ` em ${secs}` : ""}.`, sub: cal?.reminders?.length ? "Com lembretes na véspera e no dia." : google ? "Na agenda da Nolie e no Google Agenda." : "Na agenda da Nolie." };
  }
  return { title: `Pronto${secs ? ` em ${secs}` : ""}.`, sub: "Da fala do Seu José ao WhatsApp da família, sem ninguém apertar nada." };
}

export function EventScene({ detail }: { detail: SceneDetail }) {
  const reduce = useReducedMotion();
  const v = variantOf(detail);
  const tone = toneOf(v);
  const origin = originOf(detail);
  const total = totalMs(detail);
  const { lanes, converge, sequential } = lanesOf(detail, v);
  const { t, playing, play, canPlay } = usePlayback(total);

  const states = lanes.map((l) => laneStateAt(l, origin, t));
  const cState = converge ? laneStateAt(converge, origin, t) : null;
  const running = states.some((s) => s.state === "working") || cState?.state === "working";
  const allEnded = states.every((s) => s.state === "done" || s.state === "failed") && (!cState || cState.state === "done" || cState.state === "failed");
  const waiting = states.some((s) => s.state === "waiting") || cState?.state === "waiting";
  const closing = closingText(v, detail, total);
  // Replay before the first lane starts: the 10 s in which he can still correct on the wristband.
  const correcting = t !== Number.POSITIVE_INFINITY && states.length > 0 && states.every((s) => s.state === "queued");
  const elapsed = t === Number.POSITIVE_INFINITY ? total : Math.min(t, total ?? t);

  if (v === "conferir") {
    return (
      <div className="flex flex-col gap-6">
        <InterpretCard d={detail} />
        <p className="text-xs leading-[18px] text-ink-muted">O agente só registra e ajuda a família a agir: não diagnostica nem recomenda remédio.</p>
      </div>
    );
  }

  // Entrance: each block rises in, one after the other (once, when the scene mounts).
  const enter = (i: number) => (reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.5, ease: easeOutSoft, delay: 0.06 * i } });

  return (
    <motion.section {...enter(0)} aria-labelledby="scene-title" className="flex flex-col gap-4 rounded-[20px] border border-rule bg-white p-4 md:gap-5 md:p-8">
      <h2 id="scene-title" className="sr-only">O que o agente fez</h2>
      <motion.div {...enter(1)} className="flex flex-col-reverse gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-col gap-3">
          <p className="text-[13px] leading-5 text-ink-muted">O que a pulseira ouviu</p>
          <Phrase d={detail} tone={tone} />
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 md:flex-col md:flex-nowrap md:items-end md:gap-0">
          {canPlay && (
            <button type="button" onClick={play} disabled={playing} className="flex cursor-pointer items-center gap-2 rounded-full bg-ink px-4 py-2 text-[14px] leading-5 font-medium text-white transition-colors hover:bg-primary-strong disabled:opacity-60 md:self-end">
              <span aria-hidden>▶</span>{playing ? "Rodando…" : "Rodar animação"}
            </button>
          )}
          <span aria-hidden className="hidden h-3 md:block" />
          <span className={`flex items-center gap-1.5 text-[13px] leading-5 ${allEnded ? "text-ink" : waiting ? "text-pending" : "text-ink-muted"}`}>
            <span aria-hidden className={`size-2 rounded-full ${allEnded ? "bg-resolved" : waiting ? "bg-[#E5A93A]" : "animate-pulse bg-primary"}`} />
            {allEnded ? "concluído" : waiting ? "esperando você" : "em andamento"}
          </span>
          {elapsed !== null && <span className="text-[28px] leading-9 font-semibold tracking-[-0.03em] text-ink tabular-nums md:text-[40px] md:leading-[48px]">{formatSeconds(elapsed)}</span>}
          {elapsed !== null && <span className="text-[13px] leading-5 text-ink-muted">da fala ao aviso</span>}
        </div>
      </motion.div>

      <motion.div {...enter(2)}><AgentPill v={v} running={!!running || correcting} tone={tone} line={
        correcting ? "esperando 10 s: ele ainda pode corrigir na pulseira"
        : waiting ? "esperando você conferir"
        : allEnded && states.some((x) => x.state === "failed") ? "um passo não deu certo"
        : v === "socorro" && !detail.incident ? "registrado como urgente"
        : undefined} /></motion.div>
      <PhoneLine lit={states.some((x) => x.state !== "queued")} color={TONE[tone].line} />
      <Connector count={lanes.length} kind="open" color={TONE[tone].line} lit={states.map((s) => s.state !== "queued")} />

      <div className={`grid gap-3 ${lanes.length >= 3 ? "md:grid-cols-2 lg:grid-cols-3" : lanes.length === 2 ? "md:grid-cols-2" : ""}`}>
        {lanes.map((l, i) => (
          <motion.div key={l.id} {...enter(3 + i)} className={`min-w-0 ${lanes.length >= 3 && i === 2 ? "md:col-span-2 lg:col-span-1" : ""}`}>
            <LaneCard lane={l} state={states[i]!.state} progress={states[i]!.progress} index={i} sequential={sequential} detail={detail} tone={tone} />
          </motion.div>
        ))}
      </div>

      {converge && cState && (
        <>
          <PhoneLine lit={states.every((x) => x.state === "done")} color="#2F7D4F" />
          <Connector count={lanes.length} kind="close" color={TONE[tone].line} lit={states.map((s) => s.state === "done")} />
          <motion.div {...enter(3 + lanes.length)}><ConvergeCard lane={converge} state={cState.state} /></motion.div>
        </>
      )}

      {/* Only when the server supports "Quem leva?" (it sends the field, even empty). */}
      {v === "consulta" && allEnded && "companion" in detail && <CompanionRow d={detail} />}

      <AnimatePresence>
        {allEnded && (
          <motion.div key="closing" initial={reduce ? false : { opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 260, damping: 22 }}
            className={`flex flex-col items-start gap-3 rounded-[16px] px-5 py-4 text-white md:flex-row md:items-center md:justify-between ${v === "socorro" ? "bg-urgent" : "bg-ink"}`} role="status">
            <div className="flex flex-col"><span className="text-[18px] leading-6 font-semibold md:text-[20px] md:leading-7">{closing.title}</span>{closing.sub && <span className="font-serif text-[15px] text-white/80 italic">{closing.sub}</span>}</div>
            {canPlay && <button type="button" onClick={play} disabled={playing} className="cursor-pointer rounded-full border border-white/40 px-4 py-1.5 text-[13px] font-medium text-white hover:bg-white/10 disabled:opacity-50">Ver o agente de novo</button>}
          </motion.div>
        )}
      </AnimatePresence>
      <p className="text-xs leading-[18px] text-ink-muted">O agente só registra e ajuda a família a agir: não diagnostica nem recomenda remédio.</p>
    </motion.section>
  );
}

