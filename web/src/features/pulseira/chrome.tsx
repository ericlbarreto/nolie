import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";

/* Shared pieces of the wristband screens: header, status row, footer, buttons. */

function useNow(intervalMs = 15_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function formatTime(d: Date) {
  return d.toLocaleTimeString("pt-BR", { hour: "numeric", minute: "2-digit" });
}

const headerTop = { paddingTop: "max(24px, calc(env(safe-area-inset-top) + 8px))" } as const;

/** Paper header with the big clock and the date ("9:41 / Domingo / 15 de novembro"). */
export function ClockHeader() {
  const now = useNow();
  const weekday = now.toLocaleDateString("pt-BR", { weekday: "long" }).split("-")[0] ?? "";
  const day = now.toLocaleDateString("pt-BR", { day: "numeric", month: "long" });
  return (
    <header className="bg-paper">
      {/* Clock and date scale with the screen so "10:59" and "24 de novembro" fit side by side down to 320 px. */}
      <div className="flex items-end justify-between gap-3 px-6 pb-6" style={headerTop}>
        <div style={{ fontSize: "clamp(44px, 14vw, 88px)" }} className="shrink-0 font-display font-semibold leading-display tracking-tight whitespace-pre text-ink tabular-nums">
          {formatTime(now)}
        </div>
        <div className="flex min-w-0 flex-col items-end gap-0.5 pb-[0.6em] text-right">
          <div style={{ fontSize: "clamp(18px, 5.6vw, 24px)" }} className="font-display leading-display font-bold text-ink capitalize">{weekday}</div>
          <div style={{ fontSize: "clamp(14px, 4.4vw, 18px)" }} className="leading-snug font-semibold whitespace-nowrap text-ink">{day}</div>
        </div>
      </div>
    </header>
  );
}

/** Header with a single 36px title (possible fall in red, help called in paper). */
export function TitleHeader({ title, tone }: { title: string; tone: "urgent" | "paper" }) {
  const reduce = useReducedMotion();
  const urgent = tone === "urgent";
  return (
    <motion.header
      className={urgent ? "bg-urgent" : "bg-paper"}
      initial={reduce || !urgent ? false : { y: "-100%" }}
      animate={{ y: 0 }}
      transition={{ duration: 0.4, ease: easeOutSoft }}
    >
      <div className="flex items-end justify-between px-6 pb-6" style={headerTop}>
        <h1
          className={`m-0 font-display text-[36px] font-semibold leading-display tracking-[-0.01em] ${
            urgent ? "text-white" : "text-ink"
          }`}
        >
          {title}
        </h1>
      </div>
    </motion.header>
  );
}

function BatteryIcon() {
  return (
    <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden className="shrink-0 text-ink">
      <rect x="1" y="1" width="21" height="12" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <rect x="3" y="3" width="13" height="8" rx="1.5" fill="currentColor" />
      <rect x="23.5" y="5" width="1.5" height="4" rx="0.75" fill="currentColor" />
    </svg>
  );
}

/** Dashed row under the header: status on the left, battery on the right. */
export function StatusRow({ label, tone, battery }: { label: string; tone: "primary" | "urgent"; battery: number }) {
  return (
    <div className="flex items-center justify-between border-b-2 border-dashed border-rule px-6 py-4">
      <div className="flex items-center gap-2" role="status">
        <span
          className={`relative block size-2.5 shrink-0 rounded-full ${
            tone === "urgent" ? "bg-urgent text-urgent dot-ping" : "bg-primary-strong"
          }`}
        />
        <span className="text-base leading-[22px] font-semibold text-ink">{label}</span>
      </div>
      <div className="flex items-center gap-1.5" aria-label={`Bateria ${battery}%`}>
        <BatteryIcon />
        <span className="text-base leading-[22px] font-semibold text-ink">{battery}%</span>
      </div>
    </div>
  );
}

/** Dashed footer that always ends with the synthetic-data disclaimer. */
export function Footer({ children }: { children?: React.ReactNode }) {
  return (
    <footer
      className="flex flex-col gap-4 border-t-2 border-dashed border-rule px-6 pt-4"
      style={{ paddingBottom: "max(32px, calc(env(safe-area-inset-bottom) + 16px))" }}
    >
      {children}
      <p className="m-0 text-center text-sm leading-[18px] text-ink-muted">Dados sintéticos. Não substitui o 192.</p>
    </footer>
  );
}

type ButtonTone = "outline" | "solid" | "urgent";
const buttonTone: Record<ButtonTone, string> = {
  outline: "border-2 border-rule bg-bg text-ink active:bg-paper",
  solid: "bg-primary-strong text-on-primary active:opacity-90",
  urgent: "border-2 border-urgent bg-bg text-urgent active:bg-urgent-soft",
};

export function PillButton({
  tone = "outline",
  className = "",
  children,
  ...rest
}: { tone?: ButtonTone } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`flex h-touch-elder shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-full px-4 font-sans text-lg leading-[28px] font-bold transition-colors ${buttonTone[tone]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** A quiet text-only action (dev affordances, secondary exits). */
export function QuietLink({ className = "", children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`mx-auto -my-2 min-h-11 cursor-pointer bg-transparent px-3 font-sans text-sm leading-[18px] font-semibold text-ink-muted underline decoration-rule decoration-2 underline-offset-4 ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
