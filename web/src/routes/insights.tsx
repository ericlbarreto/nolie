import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { motion, useReducedMotion } from "motion/react";
import { Stagger, StaggerItem, easeOutSoft } from "../components/motion";
import { recadoPath, taskPath } from "../features/agente/home-cards";
import { AppointmentNote, highlightTitle } from "../features/agente/insights";
import { useLiveInsights, type ApiInsights } from "../features/agente/live";
import { shiftDate, spDate } from "../features/painel/home-layout";
import { ConversarButton } from "../features/diario/conversar";
import { diaryLive, useDiary } from "../features/diario/live";
import { countByFilter, RESOLUTION_TEXT, weekRangeLabel, type DiaryCategory, type DiaryEntry, type QuedaEntry, type RecadoEntry } from "../features/diario/model";
import { CATEGORY_HELP, DiaryChip, diaryStyle } from "../features/diario/ui";

const ORDER: DiaryCategory[] = ["Saúde", "Remédio", "Consulta", "Queda"];
const PARAM: Record<string, DiaryCategory> = { saude: "Saúde", remedio: "Remédio", consulta: "Consulta", quedas: "Queda" };
const TO_PARAM: Record<DiaryCategory, string> = { Saúde: "saude", Remédio: "remedio", Consulta: "consulta", Queda: "quedas" };
const SUBTITLE: Record<DiaryCategory, string> = { Saúde: "Sintomas, dores, mal-estar", Remédio: "Acabando ou esquecido", Consulta: "Médico, exame, horário", Queda: "Detectadas pela pulseira" };
const WEEKDAY_INITIAL = ["D", "S", "T", "Q", "Q", "S", "S"];

const times = (n: number) => (n === 1 ? "1 vez" : `${n} vezes`);
const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} e ${xs.at(-1)}`);

/** One factual sentence per category, from the counts: what was said and how often (report, never diagnose). */
function summary(cat: DiaryCategory, entries: DiaryEntry[], insights?: ApiInsights): string {
  const n = entries.length;
  if (n === 0) return cat === "Queda" ? "Nenhuma queda nesta semana." : "Nada nesta categoria nesta semana.";
  if (cat === "Saúde" && insights) {
    const parts = [
      ...Object.entries(insights.counts.symptoms).sort((a, b) => b[1] - a[1]).map(([k, v]) => `de ${k} ${times(v)}`),
      ...Object.entries(insights.counts.pain_by_body_part).sort((a, b) => b[1] - a[1]).map(([k, v]) => (k === "local não dito" ? `de dor ${times(v)}` : `de dor (${k}) ${times(v)}`)),
    ];
    if (parts.length) return `Ele falou ${list(parts)} nesta semana.`;
  }
  if (cat === "Queda") {
    const open = entries.some((e) => e.kind === "queda" && e.open);
    return `${n === 1 ? "Uma queda" : `${n} quedas`} nesta semana${open ? ", uma acontecendo agora" : ""}.`;
  }
  return `${n === 1 ? "Um recado" : `${n} recados`} de ${cat.toLowerCase()} nesta semana.`;
}

/** What repeated: symptoms and pains (Saúde), the highlights of the other categories, or how the falls ended. */
function repeats(cat: DiaryCategory, entries: DiaryEntry[], insights?: ApiInsights): Array<{ id: string; count: string; title: string; detail: string }> {
  if (cat === "Queda")
    return (entries as QuedaEntry[]).map((q) => ({ id: q.id, count: q.time, title: q.open ? "Acontecendo agora" : q.resolution ? RESOLUTION_TEXT[q.resolution] : "Encerrada", detail: q.date.split("-").reverse().slice(0, 2).join("/") }));
  if (!insights) return [];
  if (cat === "Saúde")
    return [
      ...Object.entries(insights.counts.symptoms).map(([k, v]) => ({ id: `s-${k}`, count: `${v}×`, title: k.charAt(0).toUpperCase() + k.slice(1), detail: "sintoma" })),
      ...Object.entries(insights.counts.pain_by_body_part).map(([k, v]) => ({ id: `p-${k}`, count: `${v}×`, title: k === "local não dito" ? "Dor" : `Dor (${k})`, detail: "dor" })),
    ].sort((a, b) => parseInt(b.count) - parseInt(a.count));
  const kinds = cat === "Remédio" ? ["medication_out", "medication_missed"] : ["appointment"];
  return insights.highlights.filter((h) => kinds.includes(h.kind)).map((h) => ({ id: `${h.kind}-${h.label}`, count: `${h.count}×`, title: highlightTitle(h), detail: h.label }));
}

export default function Insights() {
  const [now] = useState(() => new Date());
  const today = spDate(now);
  const [params, setParams] = useSearchParams();
  const cat = PARAM[params.get("categoria") ?? ""] ?? "Saúde";
  const reduce = useReducedMotion();
  const diary = useDiary(today, now);
  const insights = useLiveInsights().data ?? (diaryLive ? undefined : DEMO_INSIGHTS);
  const from = shiftDate(today, -6);
  const week = useMemo(() => diary.entries.filter((e) => e.date >= from), [diary.entries, from]);
  const counts = countByFilter(week);
  const mine = week.filter((e) => e.category === cat);
  const days = Array.from({ length: 7 }, (_, i) => shiftDate(today, i - 6));
  const perDay = days.map((d) => mine.filter((e) => e.date === d).length);
  const max = Math.max(1, ...perDay);
  const main = insights?.highlights.find((h) => (cat === "Saúde" ? h.kind === "symptom" || h.kind === "pain" : cat === "Remédio" ? h.kind.startsWith("medication") : cat === "Consulta" ? h.kind === "appointment" : false));
  const rep = repeats(cat, mine, insights);
  const style = diaryStyle(cat);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [cat]);

  return (
    <Stagger gap={0.07} className="flex flex-col gap-8 px-5 pt-6 pb-14 md:px-16 md:pt-8">
      <StaggerItem className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between md:gap-10">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-ink md:text-2xl md:leading-[38px] md:tracking-[-0.025em]">Insights do Seu José</h1>
          <p className="text-base leading-[26px] text-ink-muted">{weekRangeLabel(today)} · o que o agente juntou dos recados e das quedas.</p>
        </div>
        <ConversarButton />
      </StaggerItem>

      <StaggerItem className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-10">
        <nav aria-label="Categorias" className="flex shrink-0 flex-col gap-2 lg:w-[280px]">
          <span className="text-[12px] leading-4 font-semibold tracking-[0.06em] text-[#8E879B]">CATEGORIAS · ÚLTIMOS 7 DIAS</span>
          <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
            {ORDER.map((c) => {
              const on = c === cat;
              const s = diaryStyle(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-current={on ? "page" : undefined}
                  onClick={() => setParams({ categoria: TO_PARAM[c] }, { replace: true })}
                  className={`flex min-w-[180px] cursor-pointer items-start gap-3 rounded-xl border px-4 py-3.5 text-left transition-colors ${on ? `${s.chip} border-current` : "border-rule bg-white hover:bg-paper"}`}
                >
                  <span className={`mt-[5px] size-2.5 shrink-0 rounded-full ${s.dot}`} aria-hidden />
                  <span className="flex flex-1 flex-col gap-0.5">
                    <span className={`text-[15px] leading-5 font-semibold ${on ? "" : "text-ink"}`}>{c === "Queda" ? "Quedas" : c}</span>
                    <span className="text-[13px] leading-[18px] text-ink-muted">{SUBTITLE[c]}</span>
                  </span>
                  <span className={`text-[15px] leading-5 font-semibold ${on ? "" : c === "Queda" && counts.Queda ? "text-urgent" : "text-ink-muted"}`}>{counts[c]}</span>
                </button>
              );
            })}
          </div>
          <p className="hidden pt-2 text-[13px] leading-[18px] text-[#8E879B] lg:block">A família não precisa escolher a categoria: o agente separa sozinho pelo que o Seu José falou.</p>
        </nav>

        <motion.div
          key={cat}
          initial={reduce ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: easeOutSoft }}
          className="flex min-w-0 flex-1 flex-col gap-5"
        >
          <section className="flex flex-col gap-5 rounded-2xl border border-rule bg-white p-6">
            <div className="flex flex-wrap items-center gap-3">
              <DiaryChip category={cat} big />
              <span className="text-sm leading-5 text-ink-muted">
                {mine.length} {cat === "Queda" ? (mine.length === 1 ? "queda" : "quedas") : mine.length === 1 ? "recado" : "recados"} de {weekRangeLabel(today)}
              </span>
            </div>
            <div className="grid gap-6 md:grid-cols-2 md:gap-10">
              <div className="flex flex-col gap-2">
                <span className="text-[12px] leading-4 font-semibold tracking-[0.06em] text-[#8E879B]">O QUE ENTRA AQUI</span>
                <p className="text-sm leading-5 text-ink">{CATEGORY_HELP[cat].what}</p>
              </div>
              <div className="flex flex-col gap-2">
                <span className="text-[12px] leading-4 font-semibold tracking-[0.06em] text-[#8E879B]">O QUE O AGENTE FAZ</span>
                <p className="text-sm leading-5 text-ink">{CATEGORY_HELP[cat].does}</p>
              </div>
            </div>
          </section>

          <section className="flex flex-col gap-3 rounded-2xl bg-ink p-6">
            <span className="text-[12px] leading-4 font-semibold tracking-[0.06em] text-primary">✦ O QUE O AGENTE JUNTOU</span>
            <p className="text-[20px] leading-7 font-medium text-white">{diary.ready ? summary(cat, mine, insights) : "Carregando…"}</p>
            {cat !== "Queda" && insights?.next_appointment && (
              <p className="text-[15px] leading-[22px] text-[#C9C4D3]">Próxima consulta: {insights.next_appointment.label}.</p>
            )}
            {main && insights && cat !== "Queda" && (
              <div className="pt-1.5">
                <AppointmentNote data={insights} main={main} onDark />
              </div>
            )}
            <p className="pt-1 text-[12px] leading-4 text-[#8E879B]">Só conta o que ele disse na pulseira. Não é diagnóstico.</p>
          </section>

          <div className="flex flex-col gap-5 md:flex-row">
            <section className="flex flex-1 flex-col gap-4 rounded-2xl border border-rule bg-white p-6">
              <h2 className="text-base leading-[22px] font-semibold text-ink">{cat === "Queda" ? "Quedas por dia" : `Recados de ${cat.toLowerCase()} por dia`}</h2>
              <div className="flex h-[120px] items-end" role="img" aria-label={days.map((d, i) => `${d}: ${perDay[i]}`).join(", ")}>
                {days.map((d, i) => (
                  <div key={d} className="flex flex-1 flex-col items-center gap-2">
                    <div className="flex h-24 items-end">
                      <motion.div
                        initial={reduce ? false : { height: 4 }}
                        animate={{ height: perDay[i] ? Math.max(8, Math.round((perDay[i]! / max) * 96)) : 4 }}
                        transition={{ duration: 0.5, ease: easeOutSoft, delay: reduce ? 0 : i * 0.04 }}
                        className={`w-7 rounded-t ${perDay[i] ? style.bar : "rounded-b bg-rule"}`}
                      />
                    </div>
                    <span className={`text-[12px] leading-[14px] ${d === today ? "font-semibold text-ink" : "text-[#8E879B]"}`}>{WEEKDAY_INITIAL[new Date(`${d}T12:00:00Z`).getUTCDay()]}</span>
                  </div>
                ))}
              </div>
            </section>
            <section className="flex flex-col gap-1.5 rounded-2xl border border-rule bg-white p-6 md:w-[360px]">
              <h2 className="pb-1.5 text-base leading-[22px] font-semibold text-ink">{cat === "Queda" ? "Como terminaram" : "O que se repete"}</h2>
              {rep.length === 0 && <p className="text-sm leading-5 text-ink-muted">Nada se repetiu nesta semana.</p>}
              {rep.map((r) => (
                <div key={r.id} className="flex items-center gap-3.5 border-t border-[#F0EDF4] py-3">
                  <span className={`w-12 shrink-0 text-[20px] leading-7 font-semibold ${cat === "Queda" ? "text-urgent" : "text-primary-strong"}`}>{r.count}</span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[15px] leading-5 font-semibold text-ink">{r.title}</span>
                    <span className="text-[13px] leading-[18px] text-ink-muted">{r.detail}</span>
                  </span>
                </div>
              ))}
            </section>
          </div>

          <section className="flex flex-col rounded-2xl border border-rule bg-white p-6">
            <div className="flex items-center justify-between pb-2">
              <h2 className="text-base leading-[22px] font-semibold text-ink">{cat === "Queda" ? "As quedas" : "O que ele disse"}</h2>
              <Link to={`/painel?filtro=${TO_PARAM[cat]}`} className="text-sm leading-5 font-semibold text-primary-strong hover:underline">
                Ver no Painel →
              </Link>
            </div>
            {mine.length === 0 && <p className="text-sm leading-5 text-ink-muted">Nada nesta semana.</p>}
            {mine.map((e) => (
              <Link
                key={e.id}
                to={e.kind === "queda" ? `/alerta/${e.id}` : e.taskId ? taskPath(e.taskId) : recadoPath(e.id)}
                className="flex gap-5 border-t border-[#F0EDF4] py-3.5 transition-colors hover:bg-[#FCFBFD]"
              >
                <span className="w-[84px] shrink-0 text-[13px] leading-5 font-semibold text-ink-muted">{dayShort(e.date, today)} {e.time}</span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="text-base leading-[22px] font-medium text-ink">{e.kind === "recado" ? `“${e.quote}”` : `${e.title}${e.open ? " · acontecendo agora" : ""}`}</span>
                  <span className={`text-[13px] leading-[18px] ${e.kind === "recado" && e.urgent ? "text-urgent" : "text-ink-muted"}`}>{lineOf(e)}</span>
                </span>
              </Link>
            ))}
          </section>
        </motion.div>
      </StaggerItem>
    </Stagger>
  );
}

const SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const dayShort = (date: string, today: string) => (date === today ? "Hoje" : SHORT[new Date(`${date}T12:00:00Z`).getUTCDay()]);

function lineOf(e: DiaryEntry): string {
  if (e.kind === "queda") return e.open ? "Avisando a família" : e.resolution ? RESOLUTION_TEXT[e.resolution] : "Encerrada";
  const r = e as RecadoEntry;
  if (r.urgent) return "Marcado como urgente";
  if (r.owner?.kind === "person") return `${r.owner.name} cuida disso`;
  if (r.owner?.kind === "done") return `${r.owner.name} fez`;
  if (r.owner?.kind === "none") return "Ninguém assumiu ainda";
  return r.action;
}

/** Demo week (no API): the same counts the demo diary shows. */
const DEMO_INSIGHTS: ApiInsights = {
  from: "",
  to: "",
  text: "",
  counts: { by_type: { symptom: 3, pain: 1, medication_out: 4 }, symptoms: { tontura: 3 }, pain_by_body_part: { peito: 1 }, by_day: {} },
  highlights: [
    { kind: "symptom", label: "tontura", count: 3 },
    { kind: "medication_out", label: "remédio da pressão", count: 4 },
  ],
  total: 8,
  next_appointment: null,
};
