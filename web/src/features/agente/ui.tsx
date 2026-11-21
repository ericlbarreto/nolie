import { forwardRef, type ButtonHTMLAttributes } from "react";
import { motion } from "motion/react";
import { easeOutSoft } from "../../components/motion";

/** Dark filled button (Paper: #1C1B22, 11/18 padding, radius 6). */
export const DarkButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function DarkButton({ className = "", ...rest }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-ink px-[18px] py-[11px] text-sm leading-5 font-medium whitespace-nowrap text-white transition-colors duration-200 hover:bg-primary-strong disabled:cursor-default ${className}`}
        {...rest}
      />
    );
  },
);

/** Outline button (Paper: 1px #DEDBE3). */
export const LineButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function LineButton({ className = "", ...rest }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#DEDBE3] bg-white px-[18px] py-[11px] text-sm leading-5 font-medium whitespace-nowrap text-ink transition-colors duration-200 hover:border-ink-muted hover:bg-[#F6F5F8] ${className}`}
        {...rest}
      />
    );
  },
);

export function ChatIcon({ size = 18, color = "#FFFFFF" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M4 5h16v11H8l-4 4z" fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function ChevronDown({ open = false }: { open?: boolean }) {
  return (
    <motion.svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      aria-hidden
      className="shrink-0"
      animate={{ rotate: open ? 180 : 0 }}
      transition={{ duration: 0.25, ease: easeOutSoft }}
    >
      <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </motion.svg>
  );
}

export function PlusIcon({ size = 16, color = "#FFFFFF", width = 2.6 }: { size?: number; color?: string; width?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M12 5v14M5 12h14" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" />
    </svg>
  );
}

export function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden className="shrink-0">
      {["M4 7h16", "M10 11v6", "M14 11v6", "M6 7l1 13h10l1-13", "M9 7V4h6v3"].map((d) => (
        <path key={d} d={d} fill="none" stroke="#5E5373" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="#2B1747" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function ArrowRightIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function BackIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M19 12H5M11 6l-6 6 6 6" fill="none" stroke="#2B1747" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A check that draws itself in. */
export function DrawnCheck({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <motion.path
        d="M5 12.5l4.5 4.5L19 7.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.4, ease: easeOutSoft, delay: 0.15 }}
      />
    </svg>
  );
}

/** Small round initial (24px in task cards, 36px in lists). */
export function Initial({
  letter,
  size = 36,
  tone = "neutral",
  className = "",
}: {
  letter: string;
  size?: number;
  tone?: "primary" | "neutral" | "soft";
  className?: string;
}) {
  const bg = tone === "primary" ? "bg-primary" : tone === "soft" ? "bg-primary-soft" : "bg-[#E4E1E8]";
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-ink transition-colors duration-200 ${bg} ${className}`}
      style={{ width: size, height: size, fontSize: size <= 24 ? 11 : 14, lineHeight: size <= 24 ? "14px" : "18px" }}
      aria-hidden
    >
      {letter}
    </span>
  );
}
