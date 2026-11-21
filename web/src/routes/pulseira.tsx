import { useCallback, useEffect, useReducer } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../components/motion";
import { demoActions } from "../lib/demo-store";
import { person } from "../data/demo";
import { initialPulseira, NOTED_MS, pulseiraReducer, RECORDING_MS, type PulseiraState } from "../features/pulseira/machine";
import { ClockHeader, Footer, PillButton, QuietLink, StatusRow, TitleHeader } from "../features/pulseira/chrome";
import { AjudaBody, AnotadoBody, GravandoBody, ProntaBody, QuedaBody } from "../features/pulseira/screens";
import { useAlertFeedback, useFallSensor } from "../features/pulseira/feedback";

function PhoneIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden className="shrink-0 text-ink">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="8" y="3" width="8" height="18" rx="2" />
        <path d="M4 8v8" />
        <path d="M20 8v8" />
        <path d="M11 18h2" />
      </g>
    </svg>
  );
}

const statusFor: Record<PulseiraState["kind"], { label: string; tone: "primary" | "urgent" }> = {
  pronta: { label: "Conectada ao painel", tone: "primary" },
  gravando: { label: "Microfone ligado", tone: "primary" },
  anotado: { label: "Conectada ao painel", tone: "primary" },
  possivel_queda: { label: "Ouvindo sua resposta", tone: "urgent" },
  ajuda_acionada: { label: "Conectada ao painel", tone: "primary" },
};

export default function Pulseira() {
  const [state, dispatch] = useReducer(pulseiraReducer, initialPulseira);
  const reduce = useReducedMotion();
  const alert = useAlertFeedback();

  const speech = useCallback(() => dispatch({ type: "speech_detected" }), []);
  const fall = useCallback(() => dispatch({ type: "fall_detected", now: Date.now() }), []);
  const help = useCallback(() => dispatch({ type: "help", now: Date.now() }), []);
  useFallSensor(fall);

  // Automatic transitions: the pause ends the recording, the note fades back to listening.
  useEffect(() => {
    if (state.kind === "gravando") {
      const id = window.setTimeout(() => dispatch({ type: "speech_ended" }), RECORDING_MS);
      return () => window.clearTimeout(id);
    }
    if (state.kind === "anotado") {
      const id = window.setTimeout(() => dispatch({ type: "cancel" }), NOTED_MS);
      return () => window.clearTimeout(id);
    }
    if (state.kind === "possivel_queda") {
      const id = window.setTimeout(help, Math.max(0, state.deadline - Date.now()));
      return () => window.clearTimeout(id);
    }
  }, [state, help]);

  // Side effects of entering a state.
  const fallKey = state.kind === "possivel_queda" ? state.startedAt : null;
  useEffect(() => {
    if (fallKey !== null) alert();
  }, [fallKey]);
  const helpKey = state.kind === "ajuda_acionada" ? state.at : null;
  useEffect(() => {
    if (helpKey !== null) demoActions.startIncident();
  }, [helpKey]);

  const status = statusFor[state.kind];
  const headerKey = state.kind === "possivel_queda" ? "queda" : state.kind === "ajuda_acionada" ? "ajuda" : "clock";

  return (
    <div className="min-h-dvh bg-bg">
      <main
        className="mx-auto flex min-h-dvh w-full max-w-[390px] flex-col overflow-x-clip bg-bg font-sans text-ink"
      >
        <div key={headerKey}>
          {headerKey === "clock" && <ClockHeader />}
          {headerKey === "queda" && <TitleHeader title="Possível queda" tone="urgent" />}
          {headerKey === "ajuda" && <TitleHeader title="Avisamos a Maria" tone="paper" />}
        </div>
        <StatusRow label={status.label} tone={status.tone} battery={person.battery} />

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={state.kind}
            className="flex flex-1 flex-col"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: 0.3, ease: easeOutSoft }}
          >
            {state.kind === "pronta" && (
              <>
                <ProntaBody onDevSpeech={speech} />
                <Footer>
                  <PillButton onClick={fall}>
                    <PhoneIcon />
                    Simular queda
                  </PillButton>
                  <QuietLink onClick={speech}>Simular fala</QuietLink>
                </Footer>
              </>
            )}

            {state.kind === "gravando" && (
              <>
                <GravandoBody />
                <Footer>
                  <PillButton onClick={() => dispatch({ type: "cancel" })}>Cancelar</PillButton>
                </Footer>
              </>
            )}

            {state.kind === "anotado" && (
              <>
                <AnotadoBody />
                <Footer>
                  <div className="flex gap-3">
                    <PillButton className="flex-1" onClick={speech}>
                      Corrigir
                    </PillButton>
                    <PillButton tone="solid" className="flex-1" onClick={() => dispatch({ type: "cancel" })}>
                      Certo
                    </PillButton>
                  </div>
                </Footer>
              </>
            )}

            {state.kind === "possivel_queda" && (
              <>
                <QuedaBody
                  startedAt={state.startedAt}
                  deadline={state.deadline}
                  onOk={() => dispatch({ type: "im_ok" })}
                />
                <Footer>
                  <PillButton tone="urgent" onClick={help}>
                    Preciso de ajuda agora
                  </PillButton>
                </Footer>
              </>
            )}

            {state.kind === "ajuda_acionada" && (
              <>
                <AjudaBody at={state.at} />
                <Footer>
                  <PillButton
                    onClick={() => {
                      demoActions.falseAlarm();
                      dispatch({ type: "reset" });
                    }}
                  >
                    Estou bem, foi engano
                  </PillButton>
                </Footer>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
