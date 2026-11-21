import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { motion } from "motion/react";
import { LogoMark } from "../components/brand";
import { PageTransition, Stagger, StaggerItem, easeOutSoft } from "../components/motion";
import { ComoFunciona } from "../features/entrada/como-funciona";
import { QrModal } from "../features/entrada/qr-modal";
import { AfterIntro, IntroBackdrop, IntroEndToggle, readIntroEnd, useIntro } from "../features/entrada/intro";

/** Final hero photo per ending: the 2K photo, or the video's last frame. */
const HERO = {
  photo: { desktop: "/images/entrada/hero-desktop.jpg", mobile: "/images/entrada/hero-mobile.jpg" },
  frame: { desktop: "/images/entrada/hero-desktop-quadro.jpg", mobile: "/images/entrada/hero-mobile-quadro.jpg" },
} as const;
const END_MODE = readIntroEnd();
const INTRO_DESKTOP = "/images/entrada/intro-desktop.jpg";
const INTRO_MOBILE = "/images/entrada/intro-mobile.jpg";
const VIDEO_DESKTOP = "/video/abertura-desktop.mp4";
const VIDEO_MOBILE = "/video/abertura-mobile.mp4";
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

/** Hero height: full screen during the intro, the designed height after. */
function useHeroHeight(done: boolean, designed: number) {
  const [vh, setVh] = useState(() => (typeof window === "undefined" ? designed : window.innerHeight));
  useEffect(() => {
    const onResize = () => setVh(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return done ? designed : Math.max(vh, designed);
}

function DesktopHero({ onOpenQr, intro }: { onOpenQr: () => void; intro: ReturnType<typeof useIntro> }) {
  const { phase, done } = intro;
  const height = useHeroHeight(done, 760);
  return (
    <motion.section
      className="relative hidden overflow-clip md:block"
      initial={false}
      animate={{ height }}
      transition={{ duration: 0.8, ease: easeOutSoft }}
    >
      <IntroBackdrop
        phase={phase}
        startSrc={INTRO_DESKTOP}
        endSrc={HERO[END_MODE].desktop}
        endMode={END_MODE}
        videoSrc={VIDEO_DESKTOP}
        onVideoEnd={intro.finish}
        startStyle={{ backgroundPosition: "50% 40%" }}
        endStyle={{ backgroundPosition: "50% 40%" }}
      />
      <div className="relative mx-auto h-full max-w-[1440px]">
        <AfterIntro show={done} className="absolute inset-x-0 top-0">
          <header className="flex items-center justify-between px-14 py-6">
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
        </AfterIntro>

        <AfterIntro show={done} delay={0.15} y={18} className="absolute bottom-12 left-14 w-[540px]">
          <div className="flex flex-col gap-5 rounded-[20px] bg-white p-10">
            <h1 className="text-[56px] leading-[58px] font-semibold tracking-[-0.035em] text-ink">{HEADLINE}</h1>
            <p className="text-[18px] leading-7 text-ink-muted">{LEAD}</p>
            <div className="flex gap-3">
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
            </div>
          </div>
        </AfterIntro>

        <AfterIntro show={done} delay={0.35} y={18} className="absolute right-14 bottom-12 hidden lg:block">
          <figure className="m-0 flex w-[260px] flex-col overflow-clip rounded-[16px] bg-white">
            <div className="relative h-[200px] w-[260px] shrink-0 overflow-clip">
              <img src={WRIST} alt="" width={260} height={200} className="absolute inset-0 h-full w-full object-cover" loading="eager" />
            </div>
            <figcaption className="flex flex-col gap-0.5 px-4 py-3">
              <span className="text-[14px] leading-[18px] font-semibold text-ink">A pulseira de verdade</span>
              <span className="text-[13px] leading-[18px] text-ink-muted">Tela, microfone e sensor de movimento no pulso.</span>
            </figcaption>
          </figure>
        </AfterIntro>
      </div>
    </motion.section>
  );
}

function MobileHero({ intro }: { intro: ReturnType<typeof useIntro> }) {
  const { phase, done } = intro;
  const height = useHeroHeight(done, 520);
  return (
    <section className="md:hidden">
      <motion.div className="relative overflow-clip" initial={false} animate={{ height }} transition={{ duration: 0.8, ease: easeOutSoft }}>
        <IntroBackdrop
          phase={phase}
          startSrc={INTRO_MOBILE}
          endSrc={HERO[END_MODE].mobile}
          endMode={END_MODE}
          videoSrc={VIDEO_MOBILE}
          onVideoEnd={intro.finish}
          startStyle={{ backgroundPosition: "50% 20%" }}
          endStyle={{ backgroundPosition: "50% 20%" }}
        />
        <AfterIntro show={done} className="absolute inset-x-4 top-4">
          <header className="flex items-center justify-between">
          <Link to="/" aria-label="Nolie, início" className="flex items-center gap-2 rounded-full bg-white py-2 pr-3.5 pl-2.5">
            <LogoMark size={22} />
            <span className="text-[17px] leading-[22px] font-semibold text-ink">nolie</span>
          </Link>
          <Link to="/painel" className={`rounded-full bg-white px-3.5 py-[9px] text-[14px] leading-[18px] font-medium text-ink ${press}`}>
            Painel do cuidador
          </Link>
          </header>
        </AfterIntro>
        <AfterIntro show={done} delay={0.3} y={8} className="absolute bottom-4 left-4">
          <figure className="m-0 flex items-center gap-3 rounded-[12px] bg-white p-1.5 pr-3.5">
            <img src={WRIST} alt="" width={64} height={50} className="h-[50px] w-16 rounded-[8px] object-cover" />
            <figcaption className="flex flex-col">
              <span className="text-[13px] leading-[18px] font-semibold text-ink">A pulseira de verdade</span>
              <span className="text-[12px] leading-4 text-ink-muted">Tela, microfone e sensor no pulso</span>
            </figcaption>
          </figure>
        </AfterIntro>
      </motion.div>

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
  const intro = useIntro({ hasVideo: true });

  return (
    <PageTransition>
      <div className="flex min-h-dvh flex-col bg-white">
        <main className="flex-1">
          <DesktopHero onOpenQr={openQr} intro={intro} />
          <MobileHero intro={intro} />
          <ComoFunciona onOpenQr={openQr} />
        </main>
        <footer className="border-t border-rule">
          <p className="mx-auto max-w-[1440px] p-5 text-[13px] leading-[18px] text-ink-muted md:px-14 md:py-5 md:text-[14px]">
            Dados sintéticos. Não substitui o 192.
          </p>
        </footer>
      </div>
      <QrModal open={qrOpen} onClose={closeQr} />
      <IntroEndToggle value={END_MODE} />
    </PageTransition>
  );
}
