/** The "Abraço" logo: a dark arc embracing a lilac dot (the person). */
export function LogoMark({ size = 26, color = "var(--color-ink)" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" aria-hidden className="shrink-0">
      <path d="M40 10A22 22 0 1 0 40 46" fill="none" stroke={color} strokeWidth="8" strokeLinecap="round" />
      <circle cx="31" cy="28" r="9" fill="var(--color-primary)" />
    </svg>
  );
}

export function Logo({ size = 26, textSize = 21, color = "var(--color-ink)" }: { size?: number; textSize?: number; color?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5" aria-label="Nolie">
      <LogoMark size={size} color={color} />
      <span className="font-semibold tracking-[-0.02em]" style={{ fontSize: textSize, lineHeight: "24px", color }}>
        nolie
      </span>
    </span>
  );
}

/** Maria's avatar: brand lilac is allowed on avatars. */
export function Avatar({ initial = "M", size = 34 }: { initial?: string; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full bg-primary text-[14px] leading-[18px] font-semibold text-ink"
      style={{ width: size, height: size }}
    >
      {initial}
    </span>
  );
}

type Tone = "urgent" | "resolved" | "pending" | "muted" | "ink";
const toneColor: Record<Tone, string> = {
  urgent: "text-urgent",
  resolved: "text-resolved",
  pending: "text-pending",
  muted: "text-ink-muted",
  ink: "text-ink",
};

/** Status as coloured text with a dot. Never a pill or badge. */
export function Status({
  tone,
  children,
  live = false,
  className = "",
  dotSize = 8,
}: {
  tone: Tone;
  children: React.ReactNode;
  live?: boolean;
  className?: string;
  dotSize?: number;
}) {
  return (
    <span className={`inline-flex items-center gap-2 ${toneColor[tone]} ${className}`}>
      <span
        className={`relative inline-block shrink-0 rounded-full bg-current ${live ? "dot-ping" : ""}`}
        style={{ width: dotSize, height: dotSize }}
      />
      <span>{children}</span>
    </span>
  );
}
