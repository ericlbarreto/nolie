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

const headerTop = { paddingTop: "max(16px, calc(env(safe-area-inset-top) + 8px))" } as const;

/** Paper header with the big clock and the date ("9:41 / Domingo / 15 de novembro"). */
export function ClockHeader() {
  const now = useNow();
  const weekday = now.toLocaleDateString("pt-BR", { weekday: "long" }).split("-")[0] ?? "";
  const day = now.toLocaleDateString("pt-BR", { day: "numeric", month: "long" });
  return (
    <header className="bg-paper">
      {/* Clock and date scale with the screen so "10:59" and "24 de novembro" fit side by side down to 320 px. */}
      <div className="flex items-end justify-between gap-3 px-5 pb-4" style={headerTop}>
        <div style={{ fontSize: "clamp(36px, 11vw, 52px)" }} className="shrink-0 font-display font-semibold leading-display tracking-tight whitespace-pre text-ink tabular-nums">
          {formatTime(now)}
        </div>
        <div className="flex min-w-0 flex-col items-end gap-0.5 pb-[0.35em] text-right">
          <div style={{ fontSize: "clamp(15px, 4.2vw, 17px)" }} className="font-display leading-display font-bold text-ink capitalize">{weekday}</div>
          <div style={{ fontSize: "clamp(13px, 3.6vw, 15px)" }} className="leading-snug font-semibold whitespace-nowrap text-ink">{day}</div>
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
      <div className="flex items-end justify-between px-5 pb-4" style={headerTop}>
        <h1
          className={`m-0 font-display text-[26px] font-semibold leading-display tracking-[-0.01em] ${
            urgent ? "text-white" : "text-ink"
          }`}
        >
          {title}
        </h1>
      </div>
    </motion.header>
  );
}

/** Dashed row under the header: the connection status (no battery: a phone standing in for the wristband reports none). */
export function StatusRow({ label, tone }: { label: string; tone: "primary" | "urgent" }) {
  return (
    <div className="flex items-center justify-between border-b-2 border-dashed border-rule px-5 py-2.5">
      <div className="flex items-center gap-2" role="status">
        <span
          className={`relative block size-2 shrink-0 rounded-full ${
            tone === "urgent" ? "bg-urgent text-urgent dot-ping" : "bg-primary-strong"
          }`}
        />
        <span className="text-sm leading-[18px] font-semibold text-ink">{label}</span>
      </div>
    </div>
  );
}

/** A short line on paper under the status row (offline, a message from the family, permissions). */
export function Notice({ tone = "paper", children }: { tone?: "paper" | "urgent"; children: React.ReactNode }) {
  return (
    <p
      role="status"
      className={`m-0 mx-5 mt-3 rounded-md px-3.5 py-2.5 text-sm leading-[20px] font-medium ${
        tone === "urgent" ? "bg-urgent-soft text-urgent" : "bg-paper text-ink"
      }`}
    >
      {children}
    </p>
  );
}

/** Dashed footer that always ends with the synthetic-data disclaimer. */
export function Footer({ children }: { children?: React.ReactNode }) {
  return (
    <footer
      className="flex flex-col gap-3 border-t-2 border-dashed border-rule px-5 pt-3"
      style={{ paddingBottom: "max(16px, calc(env(safe-area-inset-bottom) + 8px))" }}
    >
      {children}
      <p className="m-0 text-center text-xs leading-4 text-ink-muted">Dados sintéticos. Não substitui o 192.</p>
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
      className={`flex h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full px-4 font-sans text-base leading-[22px] font-bold transition-colors ${buttonTone[tone]} ${className}`}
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
