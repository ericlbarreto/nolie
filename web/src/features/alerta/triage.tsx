import { useEffect, useState } from "react";
import { motion, useMotionValue, useTransform } from "motion/react";

/** Waveform from the design: [height px, voiced]. */
const bars: ReadonlyArray<readonly [number, boolean]> = [
  [6, false], [6, false], [8, false], [6, false], [20, true], [28, true], [16, true], [6, false], [6, false], [8, false],
  [6, false], [6, false], [6, false], [6, false], [18, true], [12, true], [6, false], [6, false], [6, false], [6, false],
];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function Waveform({ played }: { played?: boolean }) {
  return (
    <span className="flex items-center gap-[3px]" aria-hidden>
      {bars.map(([h, voiced], i) => (
        <span
          key={i}
          className={`w-1 shrink-0 rounded-[2px] ${
            played ? (voiced ? "bg-primary-strong" : "bg-primary") : voiced ? "bg-primary" : "bg-rule"
          }`}
          style={{ height: h }}
        />
      ))}
    </span>
  );
}

/**
 * Player for the triage clip. There is no audio file yet: it plays a silent
 * placeholder over the clip's duration so the controls and progress work.
 */
export function TriagePlayer({ seconds }: { seconds: number }) {
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const progress = useMotionValue(0);
  const clip = useTransform(progress, (p) => `inset(0 ${(100 - p * 100).toFixed(2)}% 0 0)`);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const next = Math.min(1, progress.get() + (now - last) / 1000 / seconds);
      last = now;
      progress.set(next);
      setElapsed(Math.floor(next * seconds));
      if (next >= 1) {
        setPlaying(false);
        progress.set(0);
        setElapsed(0);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, seconds, progress]);

  const started = playing || elapsed > 0;

  return (
    <div className="flex items-center gap-4 rounded-md bg-bg px-4 py-3">
      <button
        type="button"
        onClick={() => setPlaying((p) => !p)}
        aria-label={playing ? "Pausar gravação" : "Ouvir gravação"}
        aria-pressed={playing}
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary-strong transition-transform duration-150 active:scale-95"
      >
        {playing ? (
          <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden>
            <rect x="2.5" y="2" width="4" height="14" rx="1" fill="#FFFFFF" />
            <rect x="9.5" y="2" width="4" height="14" rx="1" fill="#FFFFFF" />
          </svg>
        ) : (
          <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden>
            <path d="M2 1.5v15l13-7.5z" fill="#FFFFFF" />
          </svg>
        )}
      </button>
      <div className="flex h-8 grow basis-0 items-center">
        <div
          className="relative"
          role="progressbar"
          aria-label="Progresso da gravação"
          aria-valuemin={0}
          aria-valuemax={seconds}
          aria-valuenow={elapsed}
        >
          <Waveform />
          <motion.div className="absolute inset-0 flex items-center" style={{ clipPath: clip }}>
            <Waveform played />
          </motion.div>
        </div>
      </div>
      <span className="shrink-0 text-sm leading-[18px] font-semibold text-ink-muted tabular-nums">
        {started ? clock(elapsed) : clock(seconds)}
      </span>
    </div>
  );
}

/** "Triagem" card: question, clip, transcript and how the AI read it. */
export function Triage({
  desktop,
  seconds,
  transcript,
  reading,
}: {
  desktop: boolean;
  seconds: number;
  transcript: string;
  reading: string;
}) {
  return (
    <section className={`flex flex-col gap-4 rounded-lg bg-paper ${desktop ? "p-7" : "p-5"}`}>
      <div className="flex items-baseline justify-between gap-4">
        <h2
          className={
            desktop
              ? "font-display text-2xl leading-[40px] font-bold text-ink"
              : "font-display text-[20px] leading-[26px] font-semibold text-ink"
          }
        >
          Triagem
        </h2>
        <span className="text-sm leading-[18px] text-ink-muted">Triagem, não diagnóstico</span>
      </div>
      <p className="text-base/normal text-ink">A pulseira perguntou "Você está bem?" e gravou {seconds} segundos.</p>
      <TriagePlayer seconds={seconds} />
      <div className="flex flex-col gap-[6px]">
        <span className={`text-sm leading-[18px] text-ink-muted ${desktop ? "font-bold" : "font-medium"}`}>
          Transcrição
        </span>
        <p className="text-lg/normal text-ink">{transcript}</p>
      </div>
      <div className={`flex items-start rounded-md bg-bg p-4 ${desktop ? "gap-3" : "flex-col gap-[10px]"}`}>
        <span className="flex h-7 shrink-0 items-center text-sm leading-[22px] font-semibold text-urgent">
          Sem resposta
        </span>
        <p className="text-base/normal text-ink">{reading}</p>
      </div>
    </section>
  );
}
