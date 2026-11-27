import { motion, useReducedMotion } from "motion/react";

/** Small product cards that show what the family receives: WhatsApp, Google Calendar, a call, the agent. */

const GCAL_BLUE = "#1A73E8";

function WhatsAppGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M5 19l1.2-3.6A7.5 7.5 0 1 1 9 18.3L5 19z" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

function CalendarIcon({ day = "19", size = 22 }: { day?: string; size?: number }) {
  return (
    <span className="flex shrink-0 flex-col overflow-hidden rounded-[5px] border border-[#DADCE0] bg-white" style={{ width: size, height: size }}>
      <span className="shrink-0" style={{ height: size * 0.32, background: GCAL_BLUE }} />
      <span className="flex flex-1 items-center justify-center font-bold" style={{ fontSize: size * 0.42, lineHeight: 1, color: GCAL_BLUE }}>
        {day}
      </span>
    </span>
  );
}

export function CalendarCard({ compact = false, className = "" }: { compact?: boolean; className?: string }) {
  if (compact) {
    return (
      <div className={`flex gap-3 rounded-[18px] bg-white px-4 py-3.5 shadow-[0_20px_50px_rgba(0,0,0,0.18)] ${className}`}>
        <CalendarIcon size={36} />
        <span className="flex flex-col gap-0.5">
          <span className="text-[11px] leading-[14px] font-semibold tracking-[0.04em] text-[#5F6368]">GOOGLE CALENDAR</span>
          <span className="text-[15px] leading-5 font-semibold text-[#202124]">Consulta · cardiologista</span>
          <span className="text-[12px] leading-4 text-[#5F6368]">Qui, 15:00 · Maria leva</span>
        </span>
      </div>
    );
  }
  return (
    <div className={`flex flex-col gap-2.5 rounded-2xl bg-white px-4 py-3.5 shadow-[0_14px_40px_rgba(0,0,0,0.18)] ${className}`}>
      <span className="flex items-center gap-2">
        <CalendarIcon />
        <span className="text-[12px] leading-[14px] font-semibold text-[#3C4043]">Google Calendar</span>
        <span className="text-[12px] leading-[14px] text-[#80868B]">evento criado</span>
      </span>
      <span className="flex gap-3">
        <span className="w-1 shrink-0 rounded" style={{ background: GCAL_BLUE }} />
        <span className="flex flex-col gap-0.5">
          <span className="text-[16px] leading-[22px] font-semibold text-[#202124]">Consulta · cardiologista</span>
          <span className="text-[13px] leading-[18px] text-[#5F6368]">Qui, 19 nov · 15:00 – 16:00</span>
          <span className="flex items-center gap-1.5 pt-1">
            <span className="size-5 rounded-full border-2 border-white bg-primary" />
            <span className="-ml-2.5 size-5 rounded-full border-2 border-white bg-[#F4B400]" />
            <span className="text-[12px] leading-[14px] text-[#5F6368]">Maria leva · Pedro avisado</span>
          </span>
        </span>
      </span>
    </div>
  );
}

/** Incoming call: the avatar rings while the call is going out. */
export function CallCard({ className = "" }: { className?: string }) {
  const reduce = useReducedMotion();
  return (
    <div className={`flex items-center gap-3 rounded-[20px] bg-[rgba(29,23,41,0.92)] px-4 py-3.5 shadow-[0_14px_40px_rgba(0,0,0,0.3)] backdrop-blur ${className}`}>
      <span className="relative flex size-10 shrink-0 items-center justify-center">
        {!reduce &&
          [0, 1].map((i) => (
            <motion.span
              key={i}
              className="absolute inset-0 rounded-full bg-primary"
              animate={{ scale: [1, 1.9], opacity: [0.5, 0] }}
              transition={{ duration: 1.6, repeat: Infinity, delay: i * 0.8, ease: "easeOut" }}
            />
          ))}
        <span className="relative flex size-10 items-center justify-center rounded-full bg-primary text-[15px] font-semibold text-ink">N</span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[15px] leading-5 font-semibold text-white">Nolie · possível queda</span>
        <span className="text-[13px] leading-[18px] text-[#CFC8DA]">Ligando para Pedro…</span>
      </span>
      <span className="flex gap-2">
        <span className="flex size-9 items-center justify-center rounded-full bg-[#E5484D]">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
            <path d="M3 14.5c5-4 13-4 18 0l-2 3-3.5-1.2v-2.6c-2-.6-5-.6-7 0v2.6L5 17.5l-2-3z" fill="#fff" />
          </svg>
        </span>
        <span className="flex size-9 items-center justify-center rounded-full bg-[#30A46C]">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
            <path d="M6.6 3.5l3 3.2-1.8 2.4a11 11 0 0 0 7.1 7.1l2.4-1.8 3.2 3-1.6 2.6C11.2 20.8 3.2 12.8 4 6.1l2.6-2.6z" fill="#fff" />
          </svg>
        </span>
      </span>
    </div>
  );
}

/** A plain Nolie note (agent insight, weekly summary). */
export function NoteCard({ label, time, title, body, dot }: { label: string; time: string; title: string; body: string; dot: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-2xl bg-white/95 px-[18px] py-4 shadow-[0_10px_30px_rgba(0,0,0,0.12)] backdrop-blur">
      <span className="flex items-center gap-2">
        <span className="size-[18px] rounded-[5px]" style={{ background: dot }} />
        <span className="text-[12px] leading-[14px] font-semibold tracking-[0.06em] text-ink-muted uppercase">{label}</span>
        <span className="text-[12px] leading-[14px] text-[#8E879B]">{time}</span>
      </span>
      <span className="text-[17px] leading-[22px] font-semibold text-ink">{title}</span>
      <span className="text-[15px] leading-5 text-ink-muted">{body}</span>
    </div>
  );
}

export function VoiceChip({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`flex items-center gap-2.5 rounded-full bg-white py-3 pr-[18px] pl-3 shadow-[0_16px_40px_rgba(29,23,41,0.16)] ${className}`}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
          <rect x="9" y="3" width="6" height="11" rx="3" fill="#4A2C82" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="#4A2C82" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </span>
      <span className="text-[15px] leading-5 font-medium text-ink">{text}</span>
    </div>
  );
}

/** The WhatsApp app icon as iOS draws it: green rounded square, white speech bubble with a phone. */
export function WhatsAppAppIcon({ size = 38 }: { size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center"
      style={{ width: size, height: size, borderRadius: size * 0.23, background: "linear-gradient(180deg,#5FFC7B 0%,#28D146 100%)" }}
    >
      <svg width={size * 0.66} height={size * 0.66} viewBox="0 0 32 32" aria-hidden>
        <path
          d="M16 3.5C9.1 3.5 3.5 9 3.5 15.8c0 2.4.7 4.6 1.9 6.5L3.6 28.5l6.4-1.7c1.8 1 3.9 1.5 6 1.5 6.9 0 12.5-5.5 12.5-12.3S22.9 3.5 16 3.5z"
          fill="#fff"
        />
        <path
          d="M12.2 9.6c-.3-.6-.6-.6-.9-.6h-.8c-.3 0-.7.1-1 .5-.4.4-1.3 1.3-1.3 3.1s1.4 3.6 1.5 3.8c.2.3 2.6 4.1 6.4 5.6 3.2 1.2 3.8 1 4.5.9.7-.1 2.2-.9 2.5-1.8.3-.9.3-1.6.2-1.8-.1-.2-.3-.3-.7-.5l-2.5-1.2c-.3-.1-.6-.2-.8.2-.2.4-.9 1.2-1.1 1.4-.2.2-.4.3-.8.1-.4-.2-1.5-.6-2.9-1.8-1.1-1-1.8-2.1-2-2.5-.2-.4 0-.6.2-.8l.6-.7c.2-.2.3-.4.4-.7.1-.3.1-.5 0-.7l-1.1-2.5z"
          fill="#28D146"
        />
      </svg>
    </span>
  );
}

/**
 * An iOS push notification from WhatsApp, as it lands on the family's lock screen.
 * When `play` turns true it drops in from above like a real banner.
 */
export function WhatsAppNotification({
  sender,
  children,
  time = "agora",
  play = true,
  className = "",
}: {
  sender: string;
  children: React.ReactNode;
  time?: string;
  play?: boolean;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: -24, scale: 0.96 }}
      animate={play ? { opacity: 1, y: 0, scale: 1 } : undefined}
      transition={{ type: "spring", stiffness: 260, damping: 24 }}
      className={`flex items-start gap-3 rounded-[22px] bg-[rgba(246,246,248,0.86)] p-3 pr-3.5 shadow-[0_14px_40px_rgba(0,0,0,0.22)] ring-1 ring-black/5 backdrop-blur-xl ${className}`}
      style={{ fontFamily: '-apple-system, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif' }}
    >
      <WhatsAppAppIcon />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[15px] leading-5 font-semibold text-black">{sender}</span>
          <span className="shrink-0 text-[13px] leading-4 text-[#8A8A8E]">{time}</span>
        </span>
        <span className="text-[15px] leading-5 text-black/90">{children}</span>
      </span>
    </motion.div>
  );
}

export { WhatsAppGlyph };
