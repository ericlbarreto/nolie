import { useEffect, useRef, useState } from "react";
import { motion, useMotionValue, useTransform } from "motion/react";
import { useCard } from "./ui";
import { barHeight, barLevels, envelope, isVoiced } from "./waveform";

/** The design pattern: drawn for the demo (no real clip) and while the real clip loads. [height px, voiced]. */
const bars: ReadonlyArray<readonly [number, boolean]> = [
  [6, false], [6, false], [8, false], [6, false], [20, true], [28, true], [16, true], [6, false], [6, false], [8, false],
  [6, false], [6, false], [6, false], [6, false], [18, true], [12, true], [6, false], [6, false], [6, false], [6, false],
];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** One bar plus its gap, in px: the waveform repeats the design's pattern until it fills the row. */
const BAR_STEP = 7;

/**
 * The loudness of the real clip, in fine slices (fetched and decoded in the browser once). `null` while it loads or if
 * it cannot be read: the design pattern is drawn instead.
 */
function useClipEnvelope(src?: string): { env: number[] | null; local: string | null } {
  const [env, setEnv] = useState<number[] | null>(null);
  // The same file, kept in the page: the server sends it whole (no byte ranges), so the browser cannot jump inside the
  // remote file; a local copy can be played from any point.
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    setEnv(null);
    setLocal(null);
    if (!src || typeof window === "undefined") return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    let cancelled = false;
    let url: string | null = null;
    const ctx = new Ctx();
    fetch(src)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((buf) => {
        if (!cancelled) {
          url = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
          setLocal(url);
        }
        return ctx.decodeAudioData(buf.slice(0));
      })
      .then((audio) => {
        if (!cancelled) setEnv(envelope(audio.getChannelData(0), 1200));
      })
      .catch(() => undefined)
      .finally(() => void ctx.close().catch(() => undefined));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);
  return { env, local };
}

function Waveform({ played, count, levels }: { played?: boolean; count: number; levels?: number[] | null }) {
  const shape: Array<readonly [number, boolean]> = levels?.length
    ? levels.map((l) => [barHeight(l), isVoiced(l)] as const)
    : Array.from({ length: count }, (_, i) => bars[i % bars.length]!);
  return (
    <span className="flex items-center gap-[3px]" aria-hidden>
      {shape.map(([h, voiced], i) => (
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
 * Player for the triage clip. With `src` it plays the real audio from the server; without it (the demo) it
 * plays a silent placeholder over the clip's duration so the controls and progress work.
 */
export function TriagePlayer({ seconds, src }: { seconds: number; src?: string }) {
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [failed, setFailed] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const progress = useMotionValue(0);
  const clip = useTransform(progress, (p) => `inset(0 ${(100 - p * 100).toFixed(2)}% 0 0)`);
  const track = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(bars.length);
  const { env, local } = useClipEnvelope(src);
  const levels = env ? barLevels(env, count) : null;

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const fit = () => setCount(Math.max(bars.length, Math.floor((el.clientWidth + 3) / BAR_STEP)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const toggle = () => {
    if (!src) return setPlaying((p) => !p);
    const el = audio.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => setFailed(true));
    else el.pause();
  };
  /** Length of the clip in seconds: the real file once known, else what the server said. */
  const total = () => {
    const el = audio.current;
    return el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds;
  };
  const pendingSeek = useRef<number | null>(null);
  /** Moves the clip to `fraction` (0 = start, 1 = end), playing or not. */
  const seekTo = (fraction: number) => {
    const f = Math.min(1, Math.max(0, fraction));
    progress.set(f);
    setElapsed(Math.floor(f * total()));
    const el = audio.current;
    if (!src || !el) return;
    if (el.readyState < 1) {  // the file is not loaded yet: apply it as soon as its length is known
      pendingSeek.current = f;
      el.load();
      return;
    }
    el.currentTime = f * total();
  };
  const dragging = useRef(false);
  const fractionAt = (e: { clientX: number; currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    return r.width > 0 ? (e.clientX - r.left) / r.width : 0;
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    seekTo(fractionAt(e));
    try {
      e.currentTarget.setPointerCapture(e.pointerId);  // keep following the finger even outside the bars
    } catch {
      /* some pointers cannot be captured: dragging still works while over the bars */
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current) seekTo(fractionAt(e));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = 5 / total();
    const keys: Record<string, number> = { ArrowRight: progress.get() + step, ArrowUp: progress.get() + step, ArrowLeft: progress.get() - step, ArrowDown: progress.get() - step, Home: 0, End: 1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    seekTo(keys[e.key]!);
  };

  const onTime = () => {
    const el = audio.current;
    if (!el) return;
    const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds;
    progress.set(Math.min(1, el.currentTime / total));
    setElapsed(Math.floor(el.currentTime));
  };

  useEffect(() => {
    if (!playing || src) return;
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
  }, [playing, seconds, progress, src]);

  const started = playing || elapsed > 0 || progress.get() > 0;

  return (
    <div className="flex items-center gap-4 rounded-md bg-paper px-4 py-3">
      {src && (
        <audio
          ref={audio}
          src={local ?? src}
          preload="auto"
          onLoadedMetadata={() => {
            const el = audio.current;
            if (el && pendingSeek.current !== null) {
              el.currentTime = pendingSeek.current * total();
              pendingSeek.current = null;
            }
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setElapsed(0); progress.set(0); }}
          onTimeUpdate={onTime}
          onError={() => setFailed(true)}
        />
      )}
      <button
        type="button"
        onClick={toggle}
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
      <div ref={track} className="flex h-8 min-w-0 grow basis-0 items-center overflow-hidden">
        <div
          className="relative cursor-pointer touch-none rounded-sm outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-strong"
          role="slider"
          tabIndex={0}
          aria-label="Posição da gravação"
          aria-valuemin={0}
          aria-valuemax={Math.round(total())}
          aria-valuenow={elapsed}
          aria-valuetext={`${clock(elapsed)} de ${clock(total())}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKey}
        >
          <Waveform count={count} levels={levels} />
          <motion.div className="absolute inset-0 flex items-center" style={{ clipPath: clip }}>
            <Waveform played count={count} levels={levels} />
          </motion.div>
        </div>
      </div>
      <span className="shrink-0 text-[13px] leading-[18px] font-semibold text-ink-muted tabular-nums">
        {failed ? "Sem áudio" : started ? clock(elapsed) : clock(seconds)}
      </span>
    </div>
  );
}

const NO_AUDIO = "Sem áudio desta vez.";
const RECORDING = "Gravando o áudio da pulseira. Chega em até 30 segundos.";

/** "Triagem" card: question, clip, transcript and how the AI read it. */
export function Triage({
  desktop,
  seconds,
  transcript,
  reading,
  verdict = { label: "Sem resposta", urgent: true },
  clip,
  pending = false,
}: {
  desktop: boolean;
  seconds: number;
  transcript: string;
  reading: string;
  verdict?: { label: string; urgent: boolean };
  /** `undefined`: the demo's silent placeholder. `null`: the server has no clip. Otherwise the clip's audio URL. */
  clip?: { src: string } | null;
  /** No clip yet, but the wristband may still be recording it. */
  pending?: boolean;
}) {
  const { card, h2 } = useCard();
  return (
    <section className={card}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className={h2}>Triagem</h2>
        <span className="text-[13px] leading-[18px] text-ink-muted">Triagem, não diagnóstico</span>
      </div>
      <p className="text-[15px] leading-6 text-ink">
        A pulseira perguntou "Você está bem?"{clip === null ? "." : ` e gravou ${seconds} segundos.`}
      </p>
      {clip === null ? (
        <p role="status" className="rounded-md bg-paper px-4 py-3 text-[14px] leading-5 text-ink-muted">{pending ? RECORDING : NO_AUDIO}</p>
      ) : (
        <TriagePlayer seconds={seconds} src={clip?.src} />
      )}
      {transcript && (
        <div className="flex flex-col gap-1">
          <span className="text-[13px] leading-[18px] font-medium text-ink-muted">
            Transcrição
          </span>
          <p className="text-[15px] leading-6 text-ink">“{transcript}”</p>
        </div>
      )}
      <div className={`flex items-start rounded-md bg-paper px-4 py-3 ${desktop ? "gap-3" : "flex-col gap-1"}`}>
        <span
          className={`flex min-h-6 shrink-0 items-center text-[14px] leading-5 font-semibold ${verdict.urgent ? "text-urgent" : "text-ink"}`}
        >
          {verdict.label}
        </span>
        {reading && <p className="text-[15px] leading-6 text-ink">{reading}</p>}
      </div>
    </section>
  );
}

/** The fall's audio on its own, for an incident that has a clip but no triage. */
export function ClipCard({ seconds, clip, pending = false }: { seconds: number; clip: { src: string } | null; pending?: boolean }) {
  const { card, h2 } = useCard();
  return (
    <section className={card}>
      <h2 className={h2}>Gravação</h2>
      {clip ? (
        <TriagePlayer seconds={seconds} src={clip.src} />
      ) : (
        <p role="status" className="rounded-md bg-paper px-4 py-3 text-[14px] leading-5 text-ink-muted">{pending ? RECORDING : NO_AUDIO}</p>
      )}
    </section>
  );
}
