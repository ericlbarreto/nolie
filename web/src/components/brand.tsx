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

/** Status as coloured text with a dot (pills are for timeline events, not statuses). */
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

/** The agent's sparkle: the mark for anything the agent says or leads to. */
export function Sparkle({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden className="shrink-0">
      <path d="M8 1.5c.4 3.2 1.3 4.1 4.5 4.5-3.2.4-4.1 1.3-4.5 4.5-.4-3.2-1.3-4.1-4.5-4.5 3.2-.4 4.1-1.3 4.5-4.5z" fill="currentColor" />
      <path d="M13 10.5c.2 1.3.6 1.7 1.9 1.9-1.3.2-1.7.6-1.9 1.9-.2-1.3-.6-1.7-1.9-1.9 1.3-.2 1.7-.6 1.9-1.9z" fill="var(--color-primary)" />
    </svg>
  );
}

/** WhatsApp's glyph in the current colour. */
export function WhatsAppIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0" fill="currentColor">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3-.2.2-.8.8-.8 2s.8 2.3 1 2.5c.1.2 1.6 2.5 4 3.5 1.5.6 2.1.7 2.8.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.3Z" />
    </svg>
  );
}
