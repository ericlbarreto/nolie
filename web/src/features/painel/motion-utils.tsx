import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { animate, motion, useInView, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";

/**
 * Animates its own height to match its content, so swapping children
 * (alert card to "Tudo bem") glides instead of jumping.
 */
export function AutoHeight({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  const reduce = useReducedMotion();

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <motion.div
      className={className}
      style={{ overflow: "hidden" }}
      initial={false}
      animate={{ height }}
      transition={{ duration: reduce ? 0 : 0.45, ease: easeOutSoft }}
    >
      <div ref={inner} className="relative">
        {children}
      </div>
    </motion.div>
  );
}

/** Counts from 0 up to `to` once the number scrolls into view. */
export function CountUp({ to, suffix = "" }: { to: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const [value, setValue] = useState(reduce ? to : 0);

  useEffect(() => {
    if (reduce) {
      setValue(to);
      return;
    }
    if (!inView) return;
    const controls = animate(0, to, {
      duration: 0.9,
      delay: 0.25,
      ease: easeOutSoft,
      onUpdate: (v) => setValue(Math.round(v)),
    });
    return () => controls.stop();
  }, [inView, reduce, to]);

  return (
    <span ref={ref} aria-label={`${to}${suffix}`}>
      {value}
      {suffix}
    </span>
  );
}

/** Whole minutes since `iso`, refreshed every 30 s. */
export function useMinutesSince(iso: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, [iso]);
  const started = Date.parse(iso);
  return Number.isNaN(started) ? 0 : Math.max(0, Math.floor((now - started) / 60_000));
}

export function agoLabel(minutes: number) {
  if (minutes < 1) return "agora há pouco";
  if (minutes === 1) return "há 1 minuto";
  if (minutes < 60) return `há ${minutes} minutos`;
  const hours = Math.floor(minutes / 60);
  return hours === 1 ? "há 1 hora" : `há ${hours} horas`;
}
