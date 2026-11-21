import { useCallback, useState } from "react";
import { Link } from "react-router";
import { motion, useReducedMotion } from "motion/react";
import { LogoMark } from "../components/brand";
import { PageTransition, Stagger, StaggerItem, easeOutSoft } from "../components/motion";
import { ComoFunciona } from "../features/entrada/como-funciona";
import { QrModal } from "../features/entrada/qr-modal";

const HERO_DESKTOP = "/images/entrada/hero-desktop.jpg";
const HERO_MOBILE = "/images/entrada/hero-mobile.jpg";
const WRIST = "/images/entrada/pulso-780.jpg";
const HEADLINE = "Ninguém fica sozinho no chão.";
const LEAD =
  "A Nolie é uma pulseira que percebe uma possível queda, pergunta se a pessoa está bem e chama a família até alguém responder. No dia a dia, um agente organiza o que o idoso conta.";

const press = "transition-[transform,background-color,border-color,opacity] duration-200 ease-out-soft active:scale-[0.98]";

function scrollToComoFunciona() {
  const el = document.getElementById("como-funciona");
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/** Photo layer that settles from a slight zoom. */
function HeroPhoto({ src, className, style }: { src: string; className: string; style: React.CSSProperties }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      aria-hidden
      className={className}
      style={{ backgroundImage: `url(${src})`, ...style }}
      initial={reduce ? false : { opacity: 0, scale: 1.03 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.6, ease: easeOutSoft }}
    />
  );
}

function DesktopHero({ onOpenQr }: { onOpenQr: () => void }) {
  return (
    <section className="relative hidden h-[760px] overflow-clip md:block">
      <HeroPhoto src={HERO_DESKTOP} className="absolute inset-0 bg-cover" style={{ backgroundPosition: "50% 35%" }} />
      <div className="relative mx-auto h-full max-w-[1440px]">
        <header className="absolute inset-x-0 top-0 flex items-center justify-between px-14 py-6">
          <Link to="/" aria-label="Nolie, início" className="flex items-center gap-2.5 rounded-full bg-white px-4 py-2.5">
            <LogoMark size={24} />
            <span className="text-[20px] leading-6 font-semibold tracking-[-0.02em] text-ink">nolie</span>
          </Link>
          <Link
            to="/painel"
            className={`rounded-full bg-white px-[18px] py-3 text-[15px] leading-5 font-medium text-ink hover:-translate-y-px ${press}`}
          >
            Ver painel do cuidador
          </Link>
        </header>

        <Stagger
          gap={0.09}
          delay={0.1}
          className="absolute bottom-12 left-14 flex w-[540px] flex-col gap-5 rounded-[20px] bg-white p-10"
        >
          <StaggerItem>
            <h1 className="text-[56px] leading-[58px] font-semibold tracking-[-0.035em] text-ink">{HEADLINE}</h1>
          </StaggerItem>
          <StaggerItem>
            <p className="text-[18px] leading-7 text-ink-muted">{LEAD}</p>
          </StaggerItem>
          <StaggerItem className="flex gap-3">
            <button
              type="button"
              onClick={onOpenQr}
              className={`rounded-[8px] bg-ink px-6 py-[15px] text-[16px] leading-5 font-medium whitespace-pre text-white hover:-translate-y-px hover:bg-[#2b2338] ${press}`}
            >
              Testar no celular
            </button>
            <button
              type="button"
              onClick={scrollToComoFunciona}
              className={`rounded-[8px] border border-[#DEDBE3] px-6 py-[15px] text-[16px] leading-5 font-medium whitespace-pre text-ink hover:-translate-y-px hover:border-ink-muted ${press}`}
            >
              Como funciona
            </button>
          </StaggerItem>
        </Stagger>

        <motion.figure
          className="absolute right-14 bottom-12 m-0 hidden w-[260px] flex-col overflow-clip rounded-[16px] bg-white lg:flex"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: easeOutSoft, delay: 0.35 }}
        >
          <div className="relative h-[200px] w-[260px] shrink-0 overflow-clip">
            <img src={WRIST} alt="" width={260} height={200} className="absolute inset-0 h-full w-full object-cover" loading="eager" />
          </div>
          <figcaption className="flex flex-col gap-0.5 px-4 py-3">
            <span className="text-[14px] leading-[18px] font-semibold text-ink">A pulseira de verdade</span>
            <span className="text-[13px] leading-[18px] text-ink-muted">Tela, microfone e sensor de movimento no pulso.</span>
          </figcaption>
        </motion.figure>
      </div>
    </section>
  );
}

function MobileHero() {
  return (
    <section className="md:hidden">
      <div className="relative h-[520px] overflow-clip">
        <HeroPhoto
          src={HERO_MOBILE}
          className="absolute inset-0 bg-no-repeat"
          style={{ backgroundPosition: "40% 0%", backgroundSize: "auto 520px" }}
        />
        <header className="absolute inset-x-4 top-4 flex items-center justify-between">
          <Link to="/" aria-label="Nolie, início" className="flex items-center gap-2 rounded-full bg-white py-2 pr-3.5 pl-2.5">
            <LogoMark size={22} />
            <span className="text-[17px] leading-[22px] font-semibold text-ink">nolie</span>
          </Link>
          <Link to="/painel" className={`rounded-full bg-white px-3.5 py-[9px] text-[14px] leading-[18px] font-medium text-ink ${press}`}>
            Painel do cuidador
          </Link>
        </header>
        <motion.p
          className="absolute bottom-4 left-4 m-0 rounded-[10px] bg-white px-3 py-2 text-[13px] leading-[18px] font-medium text-ink"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: easeOutSoft, delay: 0.4 }}
        >
          A pulseira de verdade, no pulso
        </motion.p>
      </div>

      <Stagger gap={0.08} delay={0.1} className="flex flex-col gap-4 px-5 pt-7 pb-9">
        <StaggerItem>
          <h1 className="text-[40px] leading-[1.04] font-semibold tracking-[-0.03em] text-ink">{HEADLINE}</h1>
        </StaggerItem>
        <StaggerItem>
          <p className="text-[17px] leading-[1.5] text-ink-muted">{LEAD}</p>
        </StaggerItem>
        <StaggerItem className="flex flex-col gap-2.5 pt-2">
          <Link
            to="/pulseira"
            className={`flex h-14 shrink-0 items-center justify-center rounded-[10px] bg-ink text-[17px] leading-[22px] font-medium text-white ${press}`}
          >
            Usar este celular como pulseira
          </Link>
          <button
            type="button"
            onClick={scrollToComoFunciona}
            className={`flex h-[52px] shrink-0 items-center justify-center rounded-[10px] border border-rule bg-white text-[16px] leading-[22px] font-medium text-ink ${press}`}
          >
            Como funciona
          </button>
        </StaggerItem>
      </Stagger>
    </section>
  );
}

export default function Entrada() {
  const [qrOpen, setQrOpen] = useState(false);
  const openQr = useCallback(() => setQrOpen(true), []);
  const closeQr = useCallback(() => setQrOpen(false), []);

  return (
    <PageTransition>
      <div className="flex min-h-dvh flex-col bg-white">
        <main className="flex-1">
          <DesktopHero onOpenQr={openQr} />
          <MobileHero />
          <ComoFunciona onOpenQr={openQr} />
        </main>
        <footer className="border-t border-rule">
          <p className="mx-auto max-w-[1440px] p-5 text-[13px] leading-[18px] text-ink-muted md:px-14 md:py-5 md:text-[14px]">
            Dados sintéticos. Não substitui o 192.
          </p>
        </footer>
      </div>
      <QrModal open={qrOpen} onClose={closeQr} />
    </PageTransition>
  );
}
