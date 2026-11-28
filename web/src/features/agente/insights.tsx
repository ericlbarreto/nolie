import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { apiPostCoded, CAREGIVER_ID, PERSON_ID } from "../../lib/api";
import { dizzinessByDay } from "./data";
import { appointmentOffer, liveEnabled, useLiveInsights, type ApiInsights } from "./live";
import { failureMessage } from "./notice";
import { useAgenteUi } from "./provider";
import { personById, useAgente } from "./state";
import { DarkButton, DrawnCheck, LineButton } from "./ui";

/**
 * "Insights da semana". Paper also plots near-falls (quase-quedas) in amber and
 * mentions them in the copy; near-falls are out of scope, so that series, its
 * legend entry and the sentence were removed. The chart keeps its layout.
 */
export function Insights({ onSeeRecados }: { onSeeRecados: () => void }) {
  const live = useLiveInsights();
  if (liveEnabled && live.data) return <LiveInsights data={live.data} onSeeRecados={onSeeRecados} />;
  // While the server answers, a quiet frame instead of the demo numbers; the demo only when it cannot be reached.
  if (liveEnabled && !live.isError)
    return (
      <InsightsFrame range="">
        <p className="rounded-lg bg-paper p-5 text-sm leading-[23px] text-ink-muted md:p-6">Carregando os insights da semana…</p>
      </InsightsFrame>
    );
  return <DemoInsights onSeeRecados={onSeeRecados} />;
}

/* ------------------------------------------------------------ server data */

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const INITIALS = ["D", "S", "T", "Q", "Q", "S", "S"];
/** Dates from the API are São Paulo calendar days (YYYY-MM-DD); read them as UTC noon so no time zone shifts the day. */
const day = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
const times = (n: number) => `${n} ${n === 1 ? "vez" : "vezes"}`;

/** "17 a 23 de nov", or "28 de out a 3 de nov" across months. */
export function weekRange(from: string, to: string) {
  const a = day(from), b = day(to);
  return a.getUTCMonth() === b.getUTCMonth()
    ? `${a.getUTCDate()} a ${b.getUTCDate()} de ${MONTHS[b.getUTCMonth()]}`
    : `${a.getUTCDate()} de ${MONTHS[a.getUTCMonth()]} a ${b.getUTCDate()} de ${MONTHS[b.getUTCMonth()]}`;
}

type Highlight = ApiInsights["highlights"][number];

/** What the highlight says, in the words of the report. Counts only: no cause and no judgement (report, never diagnose). */
export function highlightTitle(h: Highlight) {
  if (h.kind === "symptom") return `Ele falou de ${h.label} ${times(h.count)} esta semana`;
  if (h.kind === "pain") return h.label === "local não dito" ? `Ele falou de dor ${times(h.count)} esta semana` : `Ele falou de dor (${h.label}) ${times(h.count)} esta semana`;
  if (h.kind === "medication_out") return `Avisou que o remédio está acabando ${times(h.count)}`;
  if (h.kind === "medication_missed") return `Disse que esqueceu o remédio ${times(h.count)}`;
  return `${h.count === 1 ? "Uma consulta registrada" : `${h.count} consultas registradas`} esta semana`;
}

/** The days of the week with that kind of report: "Quarta, sexta e hoje." */
export function daysSentence(byDay: ApiInsights["counts"]["by_day"], kind: string, today: string) {
  const names = Object.keys(byDay).sort().filter((d) => (byDay[d]?.[kind] ?? 0) > 0).map((d) => (d === today ? "hoje" : WEEKDAYS[day(d).getUTCDay()]!));
  if (!names.length) return "";
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}

function LiveInsights({ data, onSeeRecados }: { data: ApiInsights; onSeeRecados: () => void }) {
  const { state, dispatch } = useAgente();
  const [main, ...rest] = data.highlights;
  // The open medication task, if the agent made one: the card offers "Eu cuido disso" on it.
  const remedio = state.tasks.find((t) => t.category === "Remédio" && !t.done);
  const remedioOwner = remedio?.owner.kind === "person" ? personById(remedio.owner.person).name : null;
  const others = rest.filter((h) => !(remedio && h.kind === "medication_out")).slice(0, remedio ? 1 : 2);
  // A symptom chart groups every symptom; name the one when there is only one.
  const symptomNames = Object.keys(data.counts.symptoms);
  const legend = !main ? "" : main.kind === "symptom" ? (symptomNames.length === 1 ? main.label : "Sintomas") : main.kind === "pain" ? "Dor" : main.kind === "appointment" ? "Consultas" : "Remédio";

  return (
    <InsightsFrame range={weekRange(data.from, data.to)}>
      <div className="flex flex-col gap-8 rounded-lg bg-paper p-5 md:flex-row md:p-6">
        {main ? (
          <>
            <div className="flex grow basis-0 flex-col gap-[10px]">
              <p className="flex items-center gap-2 text-[14px] leading-5 font-medium text-pending">
                <span className="size-2 shrink-0 rounded-full bg-pending" />
                O que mais apareceu
              </p>
              <h3 className="text-lg leading-[28px] font-semibold tracking-[-0.015em] text-ink">{highlightTitle(main)}</h3>
              <p className="text-sm leading-[23px] text-ink-muted">{daysSentence(data.counts.by_day, main.kind, data.to)}</p>
              <div className="flex flex-wrap gap-2 pt-[6px]">
                <LineButton onClick={onSeeRecados}>Ver recados</LineButton>
                <AppointmentNote data={data} main={main} />
              </div>
            </div>
            <WeekChart byDay={data.counts.by_day} kind={main.kind} today={data.to} legend={legend} />
          </>
        ) : (
          <div className="flex grow basis-0 flex-col gap-[6px]">
            <h3 className="text-lg leading-[28px] font-semibold tracking-[-0.015em] text-ink">Nenhum relato registrado esta semana</h3>
            <p className="text-sm leading-[23px] text-ink-muted">Quando o Seu José contar algo na pulseira, o agente junta aqui o que se repetir.</p>
          </div>
        )}
      </div>

      {(remedio || others.length > 0) && (
        <div className="flex flex-col gap-4 md:flex-row">
          {remedio && (
            <div className="flex grow basis-0 flex-col gap-[6px] rounded-lg bg-paper p-[20px]">
              <p className="text-xs leading-[18px] text-ink-muted">Remédio</p>
              <h3 className="text-base leading-6 font-semibold text-ink">{remedio.title}</h3>
              <p className="text-[14px] leading-[21px] text-ink-muted">
                {remedio.quote ? `Ele disse ${remedio.quote}. ` : ""}{remedioOwner ? `${remedioOwner} ficou de cuidar.` : "Ainda ninguém ficou de cuidar."}
              </p>
              <div className="pt-1">
                {remedioOwner ? (
                  <p className="text-[14px] leading-5 font-medium text-ink">{remedioOwner} cuida disso</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => dispatch({ type: "take", taskId: remedio.id })}
                    className="cursor-pointer rounded-sm text-[14px] leading-5 font-medium text-ink underline-offset-4 hover:underline"
                  >
                    Eu cuido disso →
                  </button>
                )}
              </div>
            </div>
          )}
          {others.map((h) => (
            <div key={`${h.kind}-${h.label}`} className="flex grow basis-0 flex-col gap-[6px] rounded-lg bg-paper p-[20px]">
              <p className="text-xs leading-[18px] text-ink-muted">Também apareceu</p>
              <h3 className="text-base leading-6 font-semibold text-ink">{highlightTitle(h)}</h3>
              <p className="text-[14px] leading-[21px] text-ink-muted">{daysSentence(data.counts.by_day, h.kind, data.to)}</p>
            </div>
          ))}
        </div>
      )}
    </InsightsFrame>
  );
}

/** "Levar para a consulta de quinta, 15h": notes the main insight for the next appointment (one note per insight). */
export function AppointmentNote({ data, main, onDark = false }: { data: ApiInsights; main: Highlight; onDark?: boolean }) {
  const qc = useQueryClient();
  const { notify } = useAgenteUi();
  const [busy, setBusy] = useState(false);
  const offer = appointmentOffer(data.next_appointment, main.label);
  if (offer.kind === "none") return null;
  if (offer.kind === "noted")
    return (
      <p className={`flex items-center gap-2 px-1 text-[14px] leading-5 font-medium ${onDark ? "text-[#8FD3A8]" : "text-resolved"}`}>
        <DrawnCheck />
        Anotado para a consulta de {offer.label}
      </p>
    );
  async function add() {
    if (offer.kind !== "add") return;
    setBusy(true);
    try {
      await apiPostCoded(`/api/persons/${PERSON_ID}/appointments/${encodeURIComponent(offer.appointmentId)}/notes`, { caregiver_id: CAREGIVER_ID, label: main.label, text: highlightTitle(main) });
    } catch (e) {
      notify(failureMessage(e));
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["voice"] });
    }
  }
  if (onDark)
    return (
      <button type="button" disabled={busy} onClick={() => void add()} className="w-fit cursor-pointer rounded-lg bg-white px-4 py-[9px] text-sm leading-[18px] font-semibold text-ink hover:bg-primary-soft disabled:opacity-50">
        Anotar para a consulta de {offer.label}
      </button>
    );
  return <DarkButton disabled={busy} className="disabled:opacity-50" onClick={() => void add()}>Levar para a consulta de {offer.label}</DarkButton>;
}

function WeekChart({ byDay, kind, today, legend }: { byDay: ApiInsights["counts"]["by_day"]; kind: string; today: string; legend: string }) {
  const reduce = useReducedMotion();
  const days = Object.keys(byDay).sort().map((d) => ({ date: d, count: byDay[d]?.[kind] ?? 0, label: INITIALS[day(d).getUTCDay()]!, today: d === today }));
  const max = Math.max(1, ...days.map((d) => d.count));
  const spoken = days.filter((d) => d.count).map((d) => `${d.today ? "hoje" : WEEKDAYS[day(d.date).getUTCDay()]} ${d.count}`).join(", ");
  return (
    <figure className="flex w-full shrink-0 flex-col gap-2 md:w-[240px]" aria-label={`${legend} por dia: ${spoken || "nenhum"}`}>
      <div className="flex h-[110px] shrink-0 items-end gap-2 border-b border-rule">
        {days.map((d, i) =>
          d.count ? (
            <motion.div
              key={d.date}
              style={{ height: `${Math.round(20 + (d.count / max) * 80)}px` }}
              className="grow basis-0 origin-bottom rounded-[3px] bg-ink"
              initial={reduce ? false : { scaleY: 0 }}
              whileInView={{ scaleY: 1 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ duration: 0.45, ease: easeOutSoft, delay: 0.05 * i }}
            />
          ) : (
            <div key={d.date} className="h-1 grow basis-0 bg-rule" />
          ),
        )}
      </div>
      <div className="flex gap-2" aria-hidden>
        {days.map((d) => (
          <span key={d.date} className={`grow basis-0 text-center text-[12px] leading-4 ${d.today ? "font-semibold text-ink" : "text-ink-muted"}`}>
            {d.label}
          </span>
        ))}
      </div>
      <figcaption className="flex gap-[14px]">
        <span className="flex items-center gap-[6px] text-[12px] leading-4 text-ink">
          <span className="size-[10px] shrink-0 rounded-[2px] bg-ink" />
          {legend.charAt(0).toUpperCase() + legend.slice(1)}
        </span>
      </figcaption>
    </figure>
  );
}

/** The section around both versions: title, the week, and the "not a diagnosis" line. */
function InsightsFrame({ range, children }: { range: string; children: ReactNode }) {
  return (
    <section id="insights" aria-labelledby="insights-title" className="flex scroll-mt-6 flex-col gap-[18px] border-t border-rule pt-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-col gap-[2px]">
          <h2 id="insights-title" className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]">
            Insights da semana
          </h2>
          <p className="text-[14px] leading-5 text-ink-muted">O que o agente percebeu juntando os recados da semana.</p>
        </div>
        <p className="text-[14px] leading-5 text-ink-muted">{range}</p>
      </div>
      {children}
      <p className="text-xs leading-[19px] text-ink-muted">
        O agente organiza o que o Seu José contou. Não é diagnóstico: leve as dúvidas ao médico.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------- demo data */

function DemoInsights({ onSeeRecados }: { onSeeRecados: () => void }) {
  const { state, dispatch } = useAgente();
  // The medication task: the demo one by id, or (with the server's data) the open medication task, if there is one.
  const remedio = state.tasks.find((t) => t.id === "remedio") ?? state.tasks.find((t) => t.category === "Remédio" && !t.done);
  const remedioOwner = remedio?.owner.kind === "person" ? personById(remedio.owner.person).name : null;

  return (
    <section id="insights" aria-labelledby="insights-title" className="flex scroll-mt-6 flex-col gap-[18px] border-t border-rule pt-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-col gap-[2px]">
          <h2 id="insights-title" className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]">
            Insights da semana
          </h2>
          <p className="text-[14px] leading-5 text-ink-muted">
            O que o agente percebeu juntando os recados com o que a pulseira mediu.
          </p>
        </div>
        <p className="text-[14px] leading-5 text-ink-muted">9 a 15 de nov</p>
      </div>

      <div className="flex flex-col gap-8 rounded-lg bg-paper p-5 md:flex-row md:p-6">
        <div className="flex grow basis-0 flex-col gap-[10px]">
          <p className="flex items-center gap-2 text-[14px] leading-5 font-medium text-pending">
            <span className="size-2 shrink-0 rounded-full bg-pending" />
            Vale ficar de olho
          </p>
          <h3 className="text-lg leading-[28px] font-semibold tracking-[-0.015em] text-ink">
            Ele falou de tontura 3 vezes esta semana
          </h3>
          <p className="text-sm leading-[23px] text-ink-muted">Quarta, sexta e hoje.</p>
          <div className="flex flex-wrap gap-2 pt-[6px]">
            <AnimatePresence mode="wait" initial={false}>
              {state.addedToAppointment ? (
                <motion.p
                  key="added"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.25 }}
                  className="inline-flex items-center gap-1.5 px-1 py-[11px] text-sm leading-5 font-medium text-resolved"
                  role="status"
                >
                  <DrawnCheck />
                  Anotado para a consulta de quinta
                </motion.p>
              ) : (
                <motion.div key="btn" exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  <DarkButton onClick={() => dispatch({ type: "addToAppointment" })}>Levar para a consulta de quinta</DarkButton>
                </motion.div>
              )}
            </AnimatePresence>
            <LineButton onClick={onSeeRecados}>Ver recados</LineButton>
          </div>
        </div>
        <DizzinessChart />
      </div>

      <div className="flex flex-col gap-4 md:flex-row">
        {remedio && <div className="flex grow basis-0 flex-col gap-[6px] rounded-lg bg-paper p-[20px]">
          <p className="text-xs leading-[18px] text-ink-muted">Remédio</p>
          <h3 className="text-base leading-6 font-semibold text-ink">Remédio da pressão deve acabar até quarta</h3>
          <p className="text-[14px] leading-[21px] text-ink-muted">
            Pelo que ele contou no domingo. {remedioOwner ? `${remedioOwner} ficou de comprar.` : "Ainda ninguém ficou de comprar."}
          </p>
          <div className="pt-1">
            {remedioOwner ? (
              <p className="text-[14px] leading-5 font-medium text-ink">{remedioOwner} cuida disso</p>
            ) : (
              <button
                type="button"
                onClick={() => dispatch({ type: "take", taskId: remedio.id })}
                className="cursor-pointer rounded-sm text-[14px] leading-5 font-medium text-ink underline-offset-4 hover:underline"
              >
                Eu cuido disso →
              </button>
            )}
          </div>
        </div>}
        <div className="flex grow basis-0 flex-col gap-[6px] rounded-lg bg-paper p-[20px]">
          <p className="text-xs leading-[18px] text-ink-muted">Rotina</p>
          <h3 className="text-base leading-6 font-semibold text-ink">Acordou no horário de sempre 6 de 7 dias</h3>
          <p className="text-[14px] leading-[21px] text-ink-muted">
            Só na segunda saiu da cama mais tarde. Foi o dia em que disse que dormiu mal.
          </p>
          <p className="pt-1 text-[14px] leading-5 font-medium text-resolved">Dentro do normal dele</p>
        </div>
      </div>

      <p className="text-xs leading-[19px] text-ink-muted">
        O agente organiza o que o Seu José contou e o que a pulseira mediu. Não é diagnóstico: leve as dúvidas ao médico.
      </p>
    </section>
  );
}

function DizzinessChart() {
  const reduce = useReducedMotion();
  return (
    <figure className="flex w-full shrink-0 flex-col gap-2 md:w-[240px]" aria-label="Relatos de tontura por dia: quarta, sexta e domingo">
      <div className="flex h-[110px] shrink-0 items-end gap-2 border-b border-rule">
        {dizzinessByDay.map((d, i) =>
          d.count ? (
            <motion.div
              key={i}
              className="h-[40px] grow basis-0 origin-bottom rounded-[3px] bg-ink"
              initial={reduce ? false : { scaleY: 0 }}
              whileInView={{ scaleY: 1 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ duration: 0.45, ease: easeOutSoft, delay: 0.05 * i }}
            />
          ) : (
            <div key={i} className="h-1 grow basis-0 bg-rule" />
          ),
        )}
      </div>
      <div className="flex gap-2" aria-hidden>
        {dizzinessByDay.map((d, i) => (
          <span
            key={i}
            className={`grow basis-0 text-center text-[12px] leading-4 ${d.today ? "font-semibold text-ink" : "text-ink-muted"}`}
          >
            {d.label}
          </span>
        ))}
      </div>
      <figcaption className="flex gap-[14px]">
        <span className="flex items-center gap-[6px] text-[12px] leading-4 text-ink">
          <span className="size-[10px] shrink-0 rounded-[2px] bg-ink" />
          Tontura
        </span>
      </figcaption>
    </figure>
  );
}
