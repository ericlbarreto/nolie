import { useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { CARD_WIDTHS, responsive } from "./images";

/**
 * "Como funciona": the section pins to the screen and the wristband turns in 3D as the page scrolls.
 * Four rendered angles cross-fade while the stage tilts, so the turn reads as one continuous move.
 */

type Step = { frame: string; alt: string; chip: string; chipTone: "ok" | "alert" | "ask" | "call"; tag: string; title: string; body: string };

const STEPS: Step[] = [
  {
    frame: "/images/landing/pulseira-0",
    alt: "Pulseira Nolie em pé, tela mostrando 14h32.",
    chip: "14h32 · tudo normal",
    chipTone: "ok",
    tag: "Um dia comum",
    title: "Fica no pulso, sem incomodar.",
    body: "Mostra a hora e fica atenta ao movimento. Ele não precisa fazer nada.",
  },
  {
    frame: "/images/landing/pulseira-1",
    alt: "Pulseira tombando de lado, como numa queda.",
    chip: "Possível queda",
    chipTone: "alert",
    tag: "01",
    title: "Percebe a queda.",
    body: "Queda livre, impacto e nenhum movimento depois. Os três juntos, não um susto qualquer.",
  },
  {
    frame: "/images/landing/pulseira-2",
    alt: "Pulseira de frente, tela perguntando “Tudo bem?”.",
    chip: "“Tudo bem?”",
    chipTone: "ask",
    tag: "02",
    title: "Pergunta se está tudo bem.",
    body: "A pulseira apita e pergunta na tela. Se ele apertar o botão ou disser “tô bem”, o alarme para. Alarme falso não vira susto.",
  },
  {
    frame: "/images/landing/pulseira-3",
    alt: "Pulseira deitada, tela mostrando “Chamando Maria”.",
    chip: "Chamando Maria…",
    chipTone: "call",
    tag: "03",
    title: "Chama até alguém responder.",
    body: "WhatsApp para a filha, ligação para o filho e, por fim, a orientação de ligar para o SAMU 192. Um por vez, até alguém confirmar.",
  },
];

const CHIP_TONE: Record<Step["chipTone"], string> = {
  ok: "bg-resolved-soft text-resolved",
  alert: "bg-urgent-soft text-urgent",
  ask: "bg-primary-soft text-primary-strong",
  call: "bg-[#E7F8EE] text-[#1F7A4A]",
};

const N = STEPS.length;

/** Opacity of frame `i`: fully on inside its slice, cross-fading at the edges. */
function useFrameOpacity(p: MotionValue<number>, i: number) {
  const a = i / N;
  const b = (i + 1) / N;
  const f = 0.04;
  const input = i === 0 ? [0, b - f, b + f] : i === N - 1 ? [a - f, a + f, 1] : [a - f, a + f, b - f, b + f];
  const output = i === 0 ? [1, 1, 0] : i === N - 1 ? [0, 1, 1] : [0, 1, 1, 0];
  return useTransform(p, input, output);
}

function Frame({ step, i, p }: { step: Step; i: number; p: MotionValue<number> }) {
  const opacity = useFrameOpacity(p, i);
  const scale = useTransform(opacity, [0, 1], [0.92, 1]);
  return (
    <motion.img
      {...responsive(step.frame, CARD_WIDTHS)}
      sizes="(min-width: 1024px) 560px, 100vw"
      alt={step.alt}
      className="absolute inset-0 size-full rounded-[40px] object-cover"
      style={{ opacity, scale }}
      loading={i === 0 ? "eager" : "lazy"}
      draggable={false}
    />
  );
}

export function BraceletScroll() {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  const p = useSpring(scrollYProgress, { stiffness: 120, damping: 26, mass: 0.4 });
  const [active, setActive] = useState(0);
  useMotionValueEvent(scrollYProgress, "change", (v) => setActive(Math.min(N - 1, Math.max(0, Math.floor(v * N)))));

  // The stage turns and tilts across the whole section: this is the "3D" read.
  const rotateY = useTransform(p, [0, 0.33, 0.66, 1], [-22, 14, -8, 18]);
  const rotateX = useTransform(p, [0, 0.33, 0.66, 1], [10, -4, 6, 14]);
  const rotateZ = useTransform(p, [0, 0.3, 0.45, 1], [0, -6, 2, 0]);
  const lift = useTransform(p, [0, 0.25, 0.32, 1], [0, 0, 18, 0]);
  const halo = useTransform(p, [0, 0.25, 0.35, 0.6, 0.85, 1], ["#E4DAF7", "#E4DAF7", "#F8D3CE", "#E4DAF7", "#D6F0E0", "#D6F0E0"]);
  const bar = useTransform(scrollYProgress, [0, 1], [0, 1]);
  const ringRotate = useTransform(p, [0, 1], [0, 240]);

  return (
    <section ref={ref} id="como-funciona" className="relative bg-white" style={{ height: reduce ? "auto" : `${N * 90 + 40}vh` }}>
      <div className={`${reduce ? "" : "sticky top-0"} flex min-h-screen flex-col justify-center gap-10 overflow-hidden px-4 py-16 md:px-10 lg:px-16`}>
        <div className="mx-auto flex w-full max-w-[1312px] flex-col gap-3">
          <span className="text-[13px] leading-4 font-semibold tracking-[0.1em] text-primary-strong uppercase">Como funciona</span>
          <h2 className="max-w-[900px] text-[40px] leading-[44px] font-bold tracking-[-0.04em] text-ink md:text-[64px] md:leading-[66px]">
            Da queda ao primeiro aviso, <span className="font-serif font-normal text-primary-strong italic">sem ninguém apertar nada.</span>
          </h2>
        </div>

        <div className="mx-auto flex w-full max-w-[1312px] flex-col items-center gap-10 lg:flex-row lg:gap-20">
          {/* Stage */}
          <div className="relative w-full shrink-0" style={{ perspective: 1400, maxWidth: "min(560px, 58vh)" }}>
            <motion.div className="absolute inset-[-12%] rounded-full blur-3xl" style={{ background: halo }} aria-hidden />
            <motion.svg
              viewBox="0 0 100 100"
              className="pointer-events-none absolute inset-[-6%] text-primary"
              style={{ rotate: reduce ? 0 : ringRotate }}
              aria-hidden
            >
              <circle cx="50" cy="50" r="48" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="0.3" strokeDasharray="0.8 2.4" />
              <circle cx="98" cy="50" r="1.1" fill="currentColor" />
            </motion.svg>
            <motion.div
              className="relative aspect-square w-full"
              style={reduce ? undefined : { rotateY, rotateX, rotateZ, y: lift, transformStyle: "preserve-3d" }}
            >
              <div className="absolute inset-0 rounded-[40px] bg-white shadow-[0_40px_80px_-20px_rgba(74,44,130,0.35)]" />
              {STEPS.map((s, i) => (
                <Frame key={s.frame} step={s} i={i} p={reduce ? scrollYProgress : p} />
              ))}
              <div className="absolute inset-0 rounded-[40px] ring-1 ring-black/5" />
            </motion.div>
            <div className="absolute -bottom-5 left-1/2 -translate-x-1/2">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={active}
                  initial={{ opacity: 0, y: 12, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -12, scale: 0.9 }}
                  transition={{ type: "spring", stiffness: 260, damping: 22 }}
                  className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-[14px] leading-5 font-semibold whitespace-nowrap shadow-[0_10px_24px_rgba(29,23,41,0.12)] ${CHIP_TONE[STEPS[active]!.chipTone]}`}
                >
                  <span className="size-2 rounded-full bg-current" />
                  {STEPS[active]!.chip}
                </motion.span>
              </AnimatePresence>
            </div>
          </div>

          {/* Steps */}
          <div className="flex w-full flex-1 gap-7">
            <div className="hidden w-[3px] shrink-0 overflow-hidden rounded-full bg-rule md:block">
              <motion.div className="h-full w-full origin-top rounded-full bg-primary-strong" style={{ scaleY: bar }} />
            </div>
            <ol className="flex flex-1 flex-col gap-8 md:gap-10">
              {STEPS.map((s, i) => {
                const on = i === active;
                return (
                  <motion.li
                    key={s.tag}
                    animate={{ opacity: on ? 1 : 0.32, x: on ? 0 : -6 }}
                    transition={{ duration: 0.4, ease: easeOutSoft }}
                    className={`flex flex-col gap-2 ${on ? "" : "max-md:hidden"}`}
                  >
                    <span className="font-serif text-[28px] leading-7 text-primary-strong italic">{s.tag}</span>
                    <span className={`font-semibold tracking-[-0.02em] text-ink transition-[font-size] ${on ? "text-[30px] leading-9" : "text-[22px] leading-7"}`}>{s.title}</span>
                    <AnimatePresence initial={false}>
                      {on && (
                        <motion.p
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.35, ease: easeOutSoft }}
                          className="max-w-[460px] overflow-hidden text-[17px] leading-[26px] text-ink-muted"
                        >
                          {s.body}
                        </motion.p>
                      )}
                    </AnimatePresence>
                  </motion.li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
