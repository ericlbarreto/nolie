import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { dizzinessByDay } from "./data";
import { personById, useAgente } from "./state";
import { DarkButton, DrawnCheck, LineButton } from "./ui";

/**
 * "Insights da semana". Paper also plots near-falls (quase-quedas) in amber and
 * mentions them in the copy; near-falls are out of scope, so that series, its
 * legend entry and the sentence were removed. The chart keeps its layout.
 */
export function Insights({ onSeeRecados }: { onSeeRecados: () => void }) {
  const { state, dispatch } = useAgente();
  // The medication task: the demo one by id, or (with the server's data) the open medication task, if there is one.
  const remedio = state.tasks.find((t) => t.id === "remedio") ?? state.tasks.find((t) => t.category === "Remédio" && !t.done);
  const remedioOwner = remedio?.owner.kind === "person" ? personById(remedio.owner.person).name : null;

  return (
    <section aria-labelledby="insights-title" className="flex flex-col gap-[18px] rounded-[16px] bg-ink p-5 md:p-[28px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-col gap-[2px]">
          <h2 id="insights-title" className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-white">
            Insights da semana
          </h2>
          <p className="text-[14px] leading-5 text-[#BDB8C7]">
            O que o agente percebeu juntando os recados com o que a pulseira mediu.
          </p>
        </div>
        <p className="text-[14px] leading-5 text-[#BDB8C7]">9 a 15 de nov</p>
      </div>

      <div className="flex flex-col gap-8 rounded-[14px] bg-white p-5 md:flex-row md:p-6">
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
        {remedio && <div className="flex grow basis-0 flex-col gap-[6px] rounded-[14px] bg-white p-[20px]">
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
        <div className="flex grow basis-0 flex-col gap-[6px] rounded-[14px] bg-white p-[20px]">
          <p className="text-xs leading-[18px] text-ink-muted">Rotina</p>
          <h3 className="text-base leading-6 font-semibold text-ink">Acordou no horário de sempre 6 de 7 dias</h3>
          <p className="text-[14px] leading-[21px] text-ink-muted">
            Só na segunda saiu da cama mais tarde. Foi o dia em que disse que dormiu mal.
          </p>
          <p className="pt-1 text-[14px] leading-5 font-medium text-resolved">Dentro do normal dele</p>
        </div>
      </div>

      <p className="text-xs leading-[19px] text-[#BDB8C7]">
        O agente organiza o que o Seu José contou e o que a pulseira mediu. Não é diagnóstico: leve as dúvidas ao médico.
      </p>
    </section>
  );
}

function DizzinessChart() {
  const reduce = useReducedMotion();
  return (
    <figure className="flex w-full shrink-0 flex-col gap-2 md:w-[240px]" aria-label="Relatos de tontura por dia: quarta, sexta e domingo">
      <div className="flex h-[110px] shrink-0 items-end gap-2 border-b border-[#DEDBE3]">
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
