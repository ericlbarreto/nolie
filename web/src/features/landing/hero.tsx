import { useRef } from "react";
import { Link } from "react-router";
import { motion, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { CalendarCard, VoiceChip, WhatsAppNotification } from "./cards";
import { onAnchorClick } from "./scroll-to";

const HERO_IMAGE = "/images/landing/hero-falando.jpg";

/** A card that drops in after `delay`, then floats gently, and leans with the pointer by `depth`. */
function FloatingCard({
  delay,
  from,
  depth,
  px,
  py,
  float = 8,
  className,
  children,
}: {
  delay: number;
  from: { x?: number; y?: number };
  depth: number;
  px: ReturnType<typeof useSpring>;
  py: ReturnType<typeof useSpring>;
  float?: number;
  className: string;
  children: React.ReactNode;
}) {
  const reduce = useReducedMotion();
  const x = useTransform(px, (v) => v * depth);
  const y = useTransform(py, (v) => v * depth);
  return (
    <motion.div className={`absolute ${className}`} style={reduce ? undefined : { x, y }}>
      <motion.div
        initial={reduce ? false : { opacity: 0, scale: 0.92, ...from }}
        animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
        transition={{ type: "spring", stiffness: 140, damping: 18, delay }}
      >
        <motion.div
          animate={reduce ? undefined : { y: [0, -float, 0] }}
          transition={{ duration: 5 + depth * 4, repeat: Infinity, ease: "easeInOut", delay: delay + 0.6 }}
        >
          {children}
        </motion.div>
      </motion.div>
    </motion.div>
  );
}

const primaryButton =
  "group inline-flex items-center gap-2 rounded-full bg-ink px-7 py-4 text-[17px] leading-[22px] font-medium text-white transition-transform duration-200 ease-out-soft hover:-translate-y-0.5 active:scale-[0.98]";

/** `entry`: in evaluator mode, the main button is "Entrar na plataforma" (signup first) instead of the QR. */
export function Hero({ onOpenQr, entry }: { onOpenQr: () => void; entry?: string }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const imgY = useTransform(scrollYProgress, [0, 1], [0, 90]);
  const imgScale = useTransform(scrollYProgress, [0, 1], [1.02, 1.12]);

  // Pointer parallax: cards lean toward the cursor, each by its own depth.
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const px = useSpring(mx, { stiffness: 80, damping: 20 });
  const py = useSpring(my, { stiffness: 80, damping: 20 });
  const onMove = (e: React.PointerEvent) => {
    if (reduce) return;
    const r = e.currentTarget.getBoundingClientRect();
    mx.set(((e.clientX - r.left) / r.width - 0.5) * 40);
    my.set(((e.clientY - r.top) / r.height - 0.5) * 40);
  };

  const words = ["Ninguém", "fica", "sozinho"];
  return (
    <section ref={ref} className="relative overflow-x-clip">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-12 pt-10 pb-20 lg:flex-row lg:items-center lg:gap-12 lg:pt-[72px] lg:pb-24 lg:pl-16">
        <div className="flex flex-col gap-7 px-4 md:px-10 lg:w-[600px] lg:shrink-0 lg:px-0">
          <motion.div
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: easeOutSoft }}
            className="flex items-center gap-2"
          >
            <span className="relative flex size-2">
              <span className="dot-ping relative size-2 rounded-full bg-resolved text-resolved" />
            </span>
            <span className="text-[13px] leading-4 font-medium text-ink-muted">Seu José disse “tô bem” · 14h33</span>
          </motion.div>

          <h1 className="text-[56px] leading-[54px] font-bold tracking-[-0.045em] text-ink md:text-[88px] md:leading-[86px]">
            {words.map((w, i) => (
              <motion.span
                key={w}
                className="mr-[0.22em] inline-block"
                initial={reduce ? false : { opacity: 0, y: 28, rotate: 2 }}
                animate={{ opacity: 1, y: 0, rotate: 0 }}
                transition={{ duration: 0.7, ease: easeOutSoft, delay: 0.08 * i }}
              >
                {/* Trailing space: readers that use textContent need real whitespace between words. It collapses visually at the end of the inline-block, so the gap still comes from the margin. */}
                {w}{" "}
              </motion.span>
            ))}
            <motion.span
              className="inline-block font-serif font-normal text-primary-strong italic"
              initial={reduce ? false : { opacity: 0, y: 28, filter: "blur(8px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ duration: 0.9, ease: easeOutSoft, delay: 0.3 }}
            >
              no chão.
            </motion.span>
          </h1>

          <motion.p
            initial={reduce ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: easeOutSoft, delay: 0.45 }}
            className="max-w-[520px] text-[19px] leading-[29px] text-ink-muted md:text-[21px] md:leading-[31px]"
          >
            Uma pulseira que percebe a queda, pergunta se está tudo bem e chama a família até alguém responder.
          </motion.p>

          <motion.p
            initial={reduce ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: easeOutSoft, delay: 0.5 }}
            className="-mt-3 max-w-[520px] text-[16px] leading-[24px] font-medium text-ink md:text-[17px] md:leading-[26px]"
          >
            Para famílias com um idoso que passa o dia sozinho em casa.
          </motion.p>

          <motion.div
            initial={reduce ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: easeOutSoft, delay: 0.55 }}
            className="flex flex-wrap items-center gap-5 pt-2"
          >
            {entry ? (
              <Link to={entry} className={primaryButton}>
                Entrar na plataforma
                <span className="transition-transform duration-200 ease-out-soft group-hover:translate-x-1">→</span>
              </Link>
            ) : (
              <button type="button" onClick={onOpenQr} className={primaryButton}>
                Simular no celular
                <span className="transition-transform duration-200 ease-out-soft group-hover:translate-x-1">→</span>
              </button>
            )}
            <a href="#como-funciona" onClick={onAnchorClick} className="text-[17px] leading-[22px] font-medium text-ink underline underline-offset-4 hover:text-primary-strong">
              Ver como funciona
            </a>
          </motion.div>

          <motion.div
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.7 }}
            className="flex flex-wrap gap-x-6 gap-y-2 pt-3 text-[13px] leading-4 text-ink-muted"
          >
            {/* {" "} between items: whitespace-only flex children are not rendered, but text readers stop gluing the items. */}
            <span>✓ Avisos no WhatsApp</span>{" "}
            <span>✓ Consultas no Google Calendar</span>{" "}
            <span>✓ “Tô bem” cancela o alarme</span>
          </motion.div>
        </div>

        <div className="relative h-[520px] shrink-0 md:h-[640px] lg:h-[760px] lg:flex-1" onPointerMove={onMove} onPointerLeave={() => (mx.set(0), my.set(0))}>
          <motion.div
            className="absolute inset-0 overflow-hidden rounded-[32px] mx-4 md:mx-10 lg:mx-0 lg:rounded-none lg:rounded-l-[40px]"
            initial={reduce ? false : { opacity: 0, clipPath: "inset(8% 0 8% 12% round 40px)" }}
            animate={{ opacity: 1, clipPath: "inset(0% 0 0% 0% round 40px)" }}
            transition={{ duration: 1.1, ease: easeOutSoft, delay: 0.15 }}
          >
            <motion.img
              src={HERO_IMAGE}
              alt="Seu José levanta o pulso e fala com a pulseira Nolie, na cozinha."
              className="size-full object-cover"
              style={reduce ? undefined : { y: imgY, scale: imgScale }}
              fetchPriority="high"
            />
          </motion.div>

          <FloatingCard delay={0.9} from={{ x: -30 }} depth={0.35} px={px} py={py} className="top-6 left-6 md:top-24 lg:-left-12">
            <VoiceChip text="“O remédio da pressão tá acabando.”" className="max-w-[86vw]" />
          </FloatingCard>
          <FloatingCard delay={1.4} from={{ x: 40 }} depth={0.6} px={px} py={py} float={10} className="top-[120px] right-6 hidden w-[340px] md:block lg:top-[200px] lg:right-10">
            <WhatsAppNotification sender="Nolie">
              Seu José avisou que o remédio da pressão está acabando. Você consegue comprar?
            </WhatsAppNotification>
          </FloatingCard>
          <FloatingCard delay={2.1} from={{ y: 40 }} depth={0.9} px={px} py={py} float={6} className="right-6 bottom-20 hidden w-[280px] md:block lg:right-[120px] lg:bottom-24">
            <CalendarCard compact />
          </FloatingCard>
          <FloatingCard delay={2.5} from={{ y: 20 }} depth={0.2} px={px} py={py} float={4} className="bottom-6 left-10 lg:bottom-10">
            <div className="flex items-center gap-2 rounded-full bg-[rgba(29,23,41,0.75)] px-3.5 py-2 backdrop-blur">
              <span className="size-2 rounded-full bg-[#4ADE80]" />
              <span className="text-[13px] leading-4 text-white">Pulseira online · bateria 78%</span>
            </div>
          </FloatingCard>
        </div>
      </div>
    </section>
  );
}
