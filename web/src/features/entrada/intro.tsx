import { useCallback, useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";

/**
 * Opening of the entry page: Seu José looks at the wristband, then looks up,
 * and only then the interface appears.
 *
 * With `videoSrc`, <IntroBackdrop> plays the opening video and the intro ends
 * when it does (or after VIDEO_TIMEOUT_MS if it cannot play). Without it, two
 * stills stand in: a short look at the wristband, then a cross-fade.
 */
export type IntroPhase = "look" | "turn" | "done";

/**
 * How the video ends, while we choose (temporary switch on the page):
 * "frame" stays on the video's last frame; "photo" cross-fades to the 2K photo.
 */
export type IntroEnd = "frame" | "photo";
const END_KEY = "nolie-intro-end";

export function readIntroEnd(): IntroEnd {
  try {
    return localStorage.getItem(END_KEY) === "photo" ? "photo" : "frame";
  } catch {
    return "frame";
  }
}

/** Saves the choice and reloads so the opening plays again with it. */
export function chooseIntroEnd(end: IntroEnd) {
  try {
    localStorage.setItem(END_KEY, end);
  } catch {
    /* without storage the switch cannot persist; nothing else breaks */
  }
  window.location.reload();
}

const SEEN_KEY = "nolie-intro-seen";
/** While we tune the intro it plays on every load. Set to true to play once per visit. */
const ONCE_PER_SESSION = false;
/** How long he looks at the wristband before turning. */
const LOOK_MS = 1200;
/** Cross-fade to the final frame, then the interface comes in. */
const TURN_MS = 900;
/** If the video cannot start or stalls, the interface still appears. */
const VIDEO_TIMEOUT_MS = 8000;

function alreadySeen() {
  try {
    return sessionStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markSeen() {
  try {
    sessionStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* storage can be blocked; the intro then plays again, which is fine */
  }
}

export function useIntro({ hasVideo = false }: { hasVideo?: boolean } = {}) {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<IntroPhase>(() => (reduce || (ONCE_PER_SESSION && alreadySeen()) ? "done" : "look"));

  const finish = useCallback(() => {
    setPhase("done");
    markSeen();
  }, []);

  // Video: it ends the intro through `onEnded`; this is only the safety net.
  useEffect(() => {
    if (phase === "done" || !hasVideo) return;
    const t = window.setTimeout(finish, VIDEO_TIMEOUT_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stills: timed phases.
  useEffect(() => {
    if (phase === "done" || hasVideo) return;
    const t1 = window.setTimeout(() => setPhase("turn"), LOOK_MS);
    const t2 = window.setTimeout(finish, LOOK_MS + TURN_MS);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
    // Run once when the intro starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Any intent to use the page skips the intro.
  useEffect(() => {
    if (phase === "done") return;
    const skip = () => finish();
    const opts = { passive: true, once: true } as const;
    window.addEventListener("wheel", skip, opts);
    window.addEventListener("touchmove", skip, opts);
    window.addEventListener("keydown", skip, { once: true });
    window.addEventListener("pointerdown", skip, { once: true });
    return () => {
      window.removeEventListener("wheel", skip);
      window.removeEventListener("touchmove", skip);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [phase, finish]);

  return { phase, done: phase === "done", finish };
}

/** The two photo layers (or, later, the video) behind the hero. */
export function IntroBackdrop({
  phase,
  startSrc,
  endSrc,
  startStyle,
  endStyle,
  videoSrc,
  onVideoEnd,
  endMode = "frame",
}: {
  phase: IntroPhase;
  startSrc: string;
  endSrc: string;
  startStyle?: React.CSSProperties;
  endStyle?: React.CSSProperties;
  videoSrc?: string;
  onVideoEnd?: () => void;
  endMode?: IntroEnd;
}) {
  const looking = phase === "look";
  // The video only plays when the page opens with the intro.
  const [withVideo] = useState(() => Boolean(videoSrc) && phase !== "done");
  const [ended, setEnded] = useState(false);
  return (
    <div aria-hidden className="absolute inset-0 overflow-clip bg-ink">
      {/* Final frame: he looks ahead. Settles from a slight zoom as he turns. */}
      <motion.div
        className="absolute inset-0 bg-cover"
        style={{ backgroundImage: `url(${endSrc})`, ...endStyle }}
        initial={phase === "done" ? false : { scale: 1.04 }}
        animate={{ scale: looking ? 1.04 : 1 }}
        transition={{ duration: 1.8, ease: easeOutSoft }}
      />

      {withVideo ? (
        /* Plays once. "frame": stays on its last frame. "photo": cross-fades
           to the 2K photo. Skipped halfway, it fades out to the photo. */
        <motion.video
          className="absolute inset-0 h-full w-full object-cover"
          style={endStyle?.backgroundPosition ? { objectPosition: String(endStyle.backgroundPosition) } : undefined}
          src={videoSrc}
          poster={startSrc}
          autoPlay
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          onEnded={() => {
            setEnded(true);
            onVideoEnd?.();
          }}
          onError={onVideoEnd}
          initial={false}
          animate={{ opacity: phase === "done" && (endMode === "photo" || !ended) ? 0 : 1 }}
          transition={{ duration: ended ? 0.8 : 0.5, ease: easeOutSoft }}
        />
      ) : videoSrc ? null : (
        /* First frame: he looks at the wristband, with a slow push-in. */
        <motion.div
          className="absolute inset-0 bg-cover"
          style={{ backgroundImage: `url(${startSrc})`, ...startStyle }}
          initial={phase === "done" ? false : { opacity: 1, scale: 1.04 }}
          animate={{ opacity: looking ? 1 : 0, scale: looking ? 1.04 : 1 }}
          transition={{
            opacity: { duration: TURN_MS / 1000, ease: [0.45, 0, 0.55, 1] },
            // Same zoom as the final frame, so both photos stay on top of each other.
            scale: { duration: 1.8, ease: easeOutSoft },
          }}
        />
      )}
    </div>
  );
}

/** Shows its children once the intro is over, with a short rise. */
export function AfterIntro({
  show,
  delay = 0,
  y = 12,
  className,
  children,
}: {
  show: boolean;
  delay?: number;
  y?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      className={className}
      initial={false}
      animate={show ? { opacity: 1, y: 0 } : { opacity: 0, y }}
      transition={{ duration: 0.6, ease: easeOutSoft, delay: show ? delay : 0 }}
      style={{ pointerEvents: show ? "auto" : "none" }}
    >
      {children}
    </motion.div>
  );
}

/** Temporary switch to compare the two endings. Remove once one is chosen. */
export function IntroEndToggle({ value }: { value: IntroEnd }) {
  const options: { id: IntroEnd; label: string }[] = [
    { id: "frame", label: "Último quadro" },
    { id: "photo", label: "Foto 2K" },
  ];
  return (
    <div className="fixed right-4 bottom-4 z-50 flex items-center gap-1 rounded-full bg-ink/90 p-1 pl-3 text-[13px] leading-[18px] text-white backdrop-blur">
      <span className="pr-1 text-white/70">Final do vídeo</span>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => o.id !== value && chooseIntroEnd(o.id)}
          className={`rounded-full px-3 py-1.5 font-medium transition-colors ${
            o.id === value ? "bg-white text-ink" : "text-white hover:bg-white/15"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
