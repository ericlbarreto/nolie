import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import type { IncidentView } from "@nolie/shared";
import { formatTime, PillButton } from "./chrome";
import { Escalation } from "../alerta/escalation";
import { escalationRows } from "../alerta/data";
import type { VoiceAck } from "./voice";
import type { LocationState } from "./location";

/* Body (middle area) of each wristband state. */

function MicIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <g fill="none" stroke="#4A2C82" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="2" width="6" height="12" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0" />
        <path d="M12 18v4" />
        <path d="M8 22h8" />
      </g>
    </svg>
  );
}

/**
 * Passive listening indicator (D13: always listening). Same visual as the
 * Paper "Toque para falar" circle, but not a button. A long press on it is a
 * hidden dev shortcut for "speech detected".
 */
export function ProntaBody({
  onDevSpeech,
  hint = "Conte um recado para a família, como uma consulta ou um remédio acabando.",
  deaf = false,
  waiting = false,
}: {
  onDevSpeech?: () => void;
  hint?: string;
  /** The microphone is off or blocked: the circle stops pulsing and stops claiming it listens. */
  deaf?: boolean;
  /** The browser is still asking for the microphone: nothing is heard yet. */
  waiting?: boolean;
}) {
  const reduce = useReducedMotion() || deaf || waiting;
  const timer = useRef<number | undefined>(undefined);
  const startPress = () => {
    if (onDevSpeech) timer.current = window.setTimeout(onDevSpeech, 700);
  };
  const endPress = () => window.clearTimeout(timer.current);
  useEffect(() => endPress, []);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-5 py-6">
      <div
        className="relative size-44 shrink-0 select-none"
        role="status"
        aria-label={deaf ? "O microfone está desligado" : waiting ? "Esperando a permissão do microfone" : "A pulseira está ouvindo"}
        onPointerDown={startPress}
        onPointerUp={endPress}
        onPointerLeave={endPress}
        onPointerCancel={endPress}
        onContextMenu={(e) => e.preventDefault()}
        style={{ WebkitTouchCallout: "none" }}
      >
        {!reduce && (
          <>
            <motion.span
              aria-hidden
              className="absolute inset-0 rounded-full border-2 border-primary"
              animate={{ scale: [1, 1.14], opacity: [0.6, 0] }}
              transition={{ duration: 3, ease: "easeOut", repeat: Infinity }}
            />
            <motion.span
              aria-hidden
              className="absolute inset-0 rounded-full border-2 border-primary"
              animate={{ scale: [1, 1.14], opacity: [0.6, 0] }}
              transition={{ duration: 3, ease: "easeOut", repeat: Infinity, delay: 1.5 }}
            />
          </>
        )}
        <motion.div
          className="relative flex size-full flex-col items-center justify-center gap-2 rounded-full border-2 border-primary bg-primary-soft"
          animate={reduce ? undefined : { scale: [1, 1.02, 1] }}
          transition={{ duration: 3, ease: "easeInOut", repeat: Infinity }}
        >
          <MicIcon />
          <div className="text-center text-[18px] leading-[22px] font-semibold text-[#4A2C82]">
            {deaf ? "Microfone" : waiting ? "Ligando o" : "Estou"}
            <br />
            {deaf ? "desligado" : waiting ? "microfone" : "ouvindo"}
          </div>
        </motion.div>
      </div>
      <p className="m-0 max-w-[280px] text-center text-base leading-normal text-ink-muted">{hint}</p>
    </div>
  );
}

const bars: { h: number; strong: boolean }[] = [
  { h: 20, strong: false },
  { h: 44, strong: false },
  { h: 64, strong: true },
  { h: 36, strong: false },
  { h: 56, strong: true },
  { h: 72, strong: true },
  { h: 40, strong: false },
  { h: 60, strong: true },
  { h: 28, strong: false },
  { h: 48, strong: false },
  { h: 16, strong: false },
];

export function GravandoBody() {
  const reduce = useReducedMotion();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-4">
      <h2 className="m-0 text-2xl leading-[40px] font-bold text-ink">Gravando…</h2>
      <div className="flex h-[72px] shrink-0 items-center gap-1.5" aria-hidden>
        {bars.map((b, i) => (
          <motion.span
            key={i}
            className={`block w-1.5 shrink-0 rounded-[3px] ${b.strong ? "bg-primary-strong" : "bg-primary"}`}
            style={{ height: b.h }}
            animate={reduce ? undefined : { scaleY: [1, 0.35 + ((i * 7) % 5) / 10, 1] }}
            transition={{ duration: 0.7 + ((i * 3) % 5) * 0.12, ease: "easeInOut", repeat: Infinity, delay: i * 0.05 }}
          />
        ))}
      </div>
      <p className="m-0 text-center text-lg leading-[28px] text-ink-muted">Para sozinho quando você terminar de falar.</p>
    </div>
  );
}

export function AnotadoBody() {
  const reduce = useReducedMotion();
  const item = (delay: number) => ({
    initial: reduce ? false : ({ opacity: 0, y: 12 } as const),
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.4, ease: easeOutSoft, delay },
  });
  return (
    <div className="flex flex-1 flex-col justify-center gap-6 p-6">
      <motion.h2 className="m-0 text-2xl leading-[40px] font-bold text-ink" {...item(0)}>
        Anotei:
      </motion.h2>
      <motion.div className="flex flex-col gap-3 rounded-lg bg-paper p-6" {...item(0.1)}>
        <div className="flex items-baseline gap-3">
          <div className="font-display text-3xl leading-display font-semibold text-ink">Qui 15h</div>
        </div>
        <div className="text-xl leading-tight font-bold text-ink">Consulta no Hospital Santa Clara</div>
        <div className="text-lg leading-normal text-ink">"Minha consulta ficou pra quinta às três"</div>
      </motion.div>
      <motion.p className="m-0 text-lg leading-normal text-ink" {...item(0.22)}>
        Avisei a família e perguntei quem vai levar você.
      </motion.p>
    </div>
  );
}

/** Seconds left until `deadline`, ticking a few times per second. */
function useSecondsLeft(deadline: number) {
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
  useEffect(() => {
    const id = window.setInterval(() => setLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 200);
    return () => window.clearInterval(id);
  }, [deadline]);
  return left;
}

const RING = 104;
const STROKE = 4;
const R = (RING - STROKE) / 2;
const C = 2 * Math.PI * R;

export function QuedaBody({ startedAt, deadline, onOk, who = "a Maria" }: { startedAt: number; deadline: number; onOk: () => void; who?: string }) {
  const reduce = useReducedMotion();
  const left = useSecondsLeft(deadline);
  const total = deadline - startedAt;
  const elapsedAtMount = useRef(Math.min(1, Math.max(0, (Date.now() - startedAt) / total)));
  const remainingMs = Math.max(0, deadline - Date.now());

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-5 py-6">
      <h2 className="m-0 text-center text-[28px] leading-tight font-bold text-ink">Você está bem?</h2>
      <div className="flex flex-col items-center gap-1">
        <div className="relative flex items-center justify-center" style={{ width: RING, height: RING }}>
          <svg width={RING} height={RING} className="absolute inset-0 -rotate-90" aria-hidden>
            <circle cx={RING / 2} cy={RING / 2} r={R} fill="none" stroke="var(--color-urgent-soft)" strokeWidth={STROKE} />
            <motion.circle
              cx={RING / 2}
              cy={RING / 2}
              r={R}
              fill="none"
              stroke="var(--color-urgent)"
              strokeWidth={STROKE}
              strokeLinecap="round"
              strokeDasharray={C}
              initial={{ strokeDashoffset: C * elapsedAtMount.current }}
              animate={{ strokeDashoffset: reduce ? C * elapsedAtMount.current : C }}
              transition={{ duration: remainingMs / 1000, ease: "linear" }}
            />
          </svg>
          <div
            className="font-display text-2xl leading-display font-semibold text-urgent tabular-nums"
            aria-live="off"
          >
            {left}
          </div>
        </div>
        <p className="m-0 max-w-[300px] text-center text-base leading-normal text-ink" aria-live="polite">
          {left === 1 ? "segundo" : "segundos"} para avisar {who}
        </p>
      </div>
      <button
        type="button"
        onClick={onOk}
        className="flex h-20 w-full shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary-strong font-sans text-lg leading-tight font-bold text-on-primary transition-opacity active:opacity-90"
      >
        Estou bem
      </button>
      <span className="sr-only">{`${left} de ${Math.round(total / 1000)} segundos`}</span>
    </div>
  );
}

type Step = {
  time: string;
  timeSize: "xl" | "18";
  timeMuted?: boolean;
  marker: "done" | "pending" | "next";
  title: string;
  titleTone: "ink" | "pending" | "muted";
  detail: string;
};

function Marker({ kind }: { kind: Step["marker"] }) {
  const reduce = useReducedMotion();
  if (kind === "done")
    return (
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-strong">
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
          <motion.path
            d="M5 12l5 5 9-10"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduce ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.45, ease: easeOutSoft, delay: 0.25 }}
          />
        </svg>
      </span>
    );
  if (kind === "pending")
    return (
      <motion.span
        className="block size-6 shrink-0 rounded-full border-[3px] border-pending"
        animate={reduce ? undefined : { opacity: [1, 0.45, 1] }}
        transition={{ duration: 2, ease: "easeInOut", repeat: Infinity }}
      />
    );
  return <span className="block size-6 shrink-0 rounded-full border-2 border-dashed border-rule" />;
}

export function AjudaBody({ at }: { at: number }) {
  const reduce = useReducedMotion();
  const steps: Step[] = [
    {
      time: formatTime(new Date(at)),
      timeSize: "xl",
      marker: "done",
      title: "Mensagem enviada para a Maria",
      titleTone: "ink",
      detail: "Pelo WhatsApp, com onde você está",
    },
    {
      time: "agora",
      timeSize: "18",
      marker: "pending",
      title: "Esperando a Maria responder",
      titleTone: "pending",
      detail: "Se ela não responder em 2 minutos, ligamos para o próximo",
    },
    {
      time: formatTime(new Date(at + 2 * 60_000)),
      timeSize: "xl",
      timeMuted: true,
      marker: "next",
      title: "Ligação para o Pedro",
      titleTone: "muted",
      detail: "Depois, orientamos chamar o SAMU 192",
    },
  ];
  const titleTone = { ink: "text-ink font-bold", pending: "text-pending font-bold", muted: "text-ink-muted font-semibold" };

  return (
    <div className="flex flex-1 flex-col gap-3 px-5 pt-5 pb-4">
      <h2 className="m-0 text-lg leading-tight font-bold text-ink">Estamos chamando sua família.</h2>
      <ol className="m-0 flex list-none flex-col p-0">
        {steps.map((s, i) => (
          <motion.li
            key={s.title}
            className={`flex items-start gap-3 py-3 ${i < steps.length - 1 ? "border-b border-primary-soft" : ""}`}
            initial={reduce ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: easeOutSoft, delay: 0.1 + i * 0.08 }}
          >
            <div
              className={`w-14 shrink-0 font-display leading-tight font-bold whitespace-pre ${
                s.timeSize === "xl" ? "text-base" : "text-sm"
              } ${s.timeMuted ? "text-ink-muted" : "text-ink"}`}
            >
              {s.time}
            </div>
            <Marker kind={s.marker} />
            <div className="flex flex-1 flex-col gap-0.5">
              <div className={`text-base leading-[22px] ${titleTone[s.titleTone]}`}>{s.title}</div>
              <div className="text-sm leading-[20px] text-ink-muted">{s.detail}</div>
            </div>
          </motion.li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------- with the API on */

const body = "flex flex-1 flex-col justify-center gap-4 px-5 py-6";

/** First run: what this phone is about to do. "Começar" asks for motion, mic and keeps the screen on. */
export function StartBody({ inAppBrowser }: { inAppBrowser: boolean }) {
  return (
    <div className={body}>
      <p className="m-0 text-[20px] leading-[28px] font-semibold text-ink">
        Este celular vai simular a pulseira do Seu José: ouvir o que você fala e perceber se você cair, como a pulseira de verdade faz. É uma demonstração: não fale dados pessoais.
      </p>
      {inAppBrowser && <p className="m-0 rounded-md bg-urgent-soft px-3.5 py-2.5 text-sm leading-[20px] font-semibold text-urgent">Abra este link no Safari ou no Chrome.</p>}
    </div>
  );
}

/** Impact seen; the 2 s stillness check runs before the alarm. */
export function VerifyingBody() {
  return (
    <div className={`${body} items-center text-center`}>
      <h2 className="m-0 text-[26px] leading-tight font-bold text-ink">Percebi um impacto.</h2>
      <p className="m-0 text-base leading-normal text-ink-muted">Verificando se você caiu…</p>
    </div>
  );
}

export function AnalysingBody() {
  return (
    <div className={`${body} items-center text-center`}>
      <h2 className="m-0 text-2xl leading-[40px] font-bold text-ink">Entendendo o que você disse…</h2>
    </div>
  );
}

export function CorrectingBody() {
  return (
    <div className={`${body} items-center text-center`}>
      <h2 className="m-0 text-2xl leading-[40px] font-bold text-ink">Pode falar de novo.</h2>
      <p className="m-0 text-lg leading-normal text-ink-muted">Vou corrigir o que anotei.</p>
    </div>
  );
}

/**
 * One quiet line under the listening circle, so the wristband never stops listening to show a screen:
 * "Entendendo…" while a phrase is with the server, then what was noted. No buttons: it commits by itself.
 */
export function LiveNote({ analysing, ack }: { analysing: boolean; ack?: VoiceAck }) {
  const reduce = useReducedMotion();
  if (!ack && !analysing) return null;
  return (
    <motion.div
      key={ack ? `ack-${ack.title}` : "analysing"}
      role="status"
      className={`mx-5 flex flex-col gap-0.5 rounded-md px-4 py-3 ${ack?.urgent ? "bg-urgent-soft" : "bg-paper"}`}
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: easeOutSoft }}
    >
      {ack ? (
        <>
          <div className="text-base leading-snug font-bold text-ink">{ack.title}</div>
          {ack.subtitle && <div className="text-sm leading-snug text-ink">{ack.subtitle}</div>}
        </>
      ) : (
        <div className="text-sm leading-snug font-semibold text-ink-muted">Entendendo o que você disse…</div>
      )}
    </motion.div>
  );
}

/** "Anotado" with the server's real understanding of the phrase. */
export function AckBody({ ack }: { ack: VoiceAck }) {
  const reduce = useReducedMotion();
  const item = (delay: number) => ({
    initial: reduce ? false : ({ opacity: 0, y: 12 } as const),
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.4, ease: easeOutSoft, delay },
  });
  return (
    <div className={body}>
      <motion.h2 className="m-0 text-2xl leading-[40px] font-bold text-ink" {...item(0)}>
        Entendi:
      </motion.h2>
      <motion.div className={`flex flex-col gap-3 rounded-lg p-6 ${ack.urgent ? "bg-urgent-soft" : "bg-paper"}`} {...item(0.1)}>
        <div className="text-xl leading-tight font-bold text-ink">{ack.title}</div>
        {ack.subtitle && <div className="text-lg leading-normal text-ink">{ack.subtitle}</div>}
      </motion.div>
      <motion.p className="m-0 text-lg leading-normal text-ink" {...item(0.22)}>
        Está certo?
      </motion.p>
    </div>
  );
}

/** "Ajuda acionada" with the real escalation steps from the server, or the waiting line. */
export function LiveAjudaBody({ view, incident, names }: { view: "steps" | "waiting" | "sending"; incident?: IncidentView; names: Record<string, string> }) {
  return (
    <div className="flex flex-1 flex-col gap-3 px-5 pt-5 pb-4">
      <h2 className="m-0 text-lg leading-tight font-bold text-ink">Estamos chamando sua família.</h2>
      {view === "steps" && incident && <Escalation rows={escalationRows(incident, names, true)} large />}
      {view === "waiting" && <p className="m-0 text-base leading-normal text-ink">Pedimos ajuda. Aguardando resposta da família.</p>}
      {view === "sending" && <p className="m-0 text-base leading-normal text-ink-muted">Avisando a família…</p>}
    </div>
  );
}

const locationText: Partial<Record<LocationState, string>> = {
  asking: "Aguardando a permissão de localização…",
  on: "Mostrando onde este celular está no painel da família.",
  temporary: "Localização temporariamente indisponível.",
  denied: "A localização está desligada. Para ligar, permita a localização para este site nos ajustes do navegador.",
  unavailable: "Este celular não informa a localização.",
};

/** Consent card for the phone's location (only this page ever sends it), with its off switch. */
export function LocationCard({ state, dismissed, onShare, onDismiss, onStop }: { state: LocationState; dismissed: boolean; onShare: () => void; onDismiss: () => void; onStop: () => void }) {
  if (state === "off" && dismissed) return null;
  return (
    <section className="mx-5 mb-3 flex flex-col gap-3 rounded-lg bg-paper p-4">
      <p className="m-0 text-sm leading-[20px] text-ink">
        {state === "off" ? "Mostrar onde este celular está no painel da família? Fica só durante a demonstração." : locationText[state]}
      </p>
      {state === "off" && (
        <div className="flex flex-col gap-2">
          <PillButton tone="solid" onClick={onShare}>Compartilhar localização</PillButton>
          <PillButton onClick={onDismiss}>Agora não</PillButton>
        </div>
      )}
      {(state === "on" || state === "temporary" || state === "asking") && <PillButton onClick={onStop}>Parar de compartilhar</PillButton>}
    </section>
  );
}
