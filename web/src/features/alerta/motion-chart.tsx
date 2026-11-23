import { motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { formatG, traceRangeLabel, tracePhases, traceSamples, traceTicks, traceWindow } from "./data";

/* Chart space is the design's 760×230 viewBox. */
const W = 760;
const x = (ms: number) => (ms / traceWindow.ms) * W;
/**
 * Piecewise scale so both the free-fall dip (below 1 g) and the impact spike
 * read clearly, as in the design: 0 g → 193, 1 g → 155, 8,9 g → 38.
 */
const y = (g: number) => (g <= 1 ? 193 - 38 * g : 155 - ((g - 1) * 117) / 7.9);

const linePath = traceSamples.map(([ms, g], i) => `${i ? "L" : "M"}${x(ms).toFixed(1)} ${y(g).toFixed(1)}`).join(" ");
const peak = traceSamples.reduce((a, b) => (b[1] > a[1] ? b : a));
const peakX = x(peak[0]);
const peakY = y(peak[1]);

const LINE = "#2B1747";
const MUTED = "var(--color-ink-muted)";

function Bands({ reduce }: { reduce: boolean }) {
  const bands = [
    { r: tracePhases.freeFall, fill: "#EDE5FB" },
    { r: tracePhases.impact, fill: "#FDECEA" },
    { r: tracePhases.still, fill: "#F6F2FC" },
  ];
  return (
    <>
      {bands.map(({ r, fill }, i) => (
        <motion.rect
          key={fill}
          x={x(r[0])}
          y={20}
          width={x(r[1]) - x(r[0])}
          height={190}
          fill={fill}
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, ease: easeOutSoft, delay: 0.1 + i * 0.08 }}
        />
      ))}
    </>
  );
}

function Trace({ strokeWidth, r, reduce }: { strokeWidth: number; r: number; reduce: boolean }) {
  return (
    <>
      <motion.path
        d={linePath}
        fill="none"
        stroke={LINE}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduce ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.2, ease: easeOutSoft, delay: 0.15 }}
      />
      <motion.circle
        cx={peakX}
        cy={peakY}
        r={r}
        fill="var(--color-urgent)"
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        initial={reduce ? false : { scale: 0, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.4, ease: easeOutSoft, delay: 1.05 }}
      />
    </>
  );
}

/** The measured values of a server incident; a missing value is left out. */
export function liveStats(impactG: number | undefined, live: { freeFallMs?: number; calm?: boolean }): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [];
  if (impactG !== undefined) out.push({ label: "Impacto", value: formatG(impactG) });
  if (live.freeFallMs !== undefined) out.push({ label: "Queda livre", value: `${live.freeFallMs} ms` });
  if (live.calm !== undefined) out.push({ label: "Depois do impacto", value: live.calm ? "Imóvel" : "Com movimento" });
  return out;
}

/** "O que a pulseira sentiu": acceleration trace around the possible fall. */
export function MotionChart({
  desktop,
  impactG,
  live,
}: {
  desktop: boolean;
  impactG: number | undefined;
  /** With the server's data: the real numbers, no invented times (the API sends the peak, not the samples). */
  live?: { freeFallMs?: number; calm?: boolean };
}) {
  const reduce = !!useReducedMotion();
  if (live) {
    // Only what the wristband measured: the API sends the peak, not the samples, so nothing is drawn.
    const stats = liveStats(impactG, live);
    if (stats.length === 0) return null;
    return (
      <section className={`flex flex-col gap-3 rounded-lg border-2 border-primary-soft ${desktop ? "p-7" : "p-5"}`}>
        <h2 className={desktop ? "font-display text-2xl leading-[40px] font-bold text-ink" : "font-display text-[20px] leading-[26px] font-semibold text-ink"}>
          O que a pulseira sentiu
        </h2>
        <dl className="m-0 flex flex-wrap gap-x-8 gap-y-3">
          {stats.map((st) => (
            <div key={st.label} className="flex flex-col gap-[2px]">
              <dt className="text-sm leading-[18px] text-ink-muted">{st.label}</dt>
              <dd className="m-0 text-lg/normal font-semibold text-ink">{st.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    );
  }

  const impact = `Impacto ${formatG(impactG ?? 0)}`;

  if (!desktop) {
    return (
      <section className="flex flex-col gap-3 rounded-lg border-2 border-primary-soft p-5">
        <h2 className="font-display text-[20px] leading-[26px] font-semibold text-ink">O que a pulseira sentiu</h2>
        <svg
          viewBox={`0 0 ${W} 230`}
          preserveAspectRatio="none"
          className="block h-[110px] w-full"
          role="img"
          aria-label={`Queda livre, ${impact.toLowerCase()} e imóvel depois`}
        >
          <Bands reduce={reduce} />
          <Trace strokeWidth={5} r={12} reduce={reduce} />
        </svg>
        <div className="flex flex-wrap gap-2">
          <span className="flex h-7 items-center text-sm leading-[18px] font-medium text-primary-strong">Queda livre</span>
          <span className="flex h-7 items-center text-sm leading-[18px] font-medium text-urgent">{impact}</span>
          {(
            <span className="flex h-7 items-center text-sm leading-[18px] font-medium text-ink-muted">Imóvel depois</span>
          )}
        </div>
      </section>
    );
  }

  const label = { fontFamily: "var(--font-sans)", fontSize: 14, fontWeight: 700 } as const;
  const tick = { fontFamily: "var(--font-sans)", fontSize: 13, fill: MUTED } as const;
  const fadeLate = {
    initial: reduce ? false : { opacity: 0 },
    animate: { opacity: 1 },
    transition: { duration: 0.4, ease: easeOutSoft, delay: 1.15 },
  } as const;

  return (
    <section className="flex flex-col gap-4 rounded-lg border-2 border-primary-soft p-7">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-display text-2xl leading-[40px] font-bold text-ink">O que a pulseira sentiu</h2>
        <span className="text-sm leading-[18px] text-ink-muted">{traceRangeLabel}</span>
      </div>
      <svg
        viewBox={`0 0 ${W} 230`}
        className="block h-auto w-full max-w-[760px] overflow-visible"
        role="img"
        aria-label={`Movimento normal, queda livre, ${impact.toLowerCase()} e imóvel desde então`}
      >
        <Bands reduce={reduce} />
        <line x1="0" y1="155" x2={W} y2="155" stroke="#D9CCF0" strokeDasharray="4 4" />
        <Trace strokeWidth={3} r={7} reduce={reduce} />
        <text x="0" y="14" {...label} fill={MUTED}>
          Normal
        </text>
        <text x={x(tracePhases.freeFall[0]) - 7} y="14" {...label} fill="#6A3FC1">
          Queda livre
        </text>
        <motion.text x={peakX + 12} y="34" {...label} fill="var(--color-urgent)" {...fadeLate}>
          {impact}
        </motion.text>
        {(
          <text x={x(tracePhases.still[0]) + 24} y="14" {...label} fill={MUTED}>
            Imóvel desde então
          </text>
        )}
        {traceTicks.map((t, i) => (
          <text
            key={t.label}
            x={x(t.ms)}
            y="228"
            textAnchor={i === traceTicks.length - 1 ? "end" : "start"}
            {...tick}
          >
            {t.label}
          </text>
        ))}
      </svg>
      <p className="text-base/normal text-ink">
        Meio segundo de queda livre, um impacto forte e nenhum movimento depois. É o padrão que a Nolie chama de possível queda.
      </p>
    </section>
  );
}
