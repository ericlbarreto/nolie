import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { motion, useMotionValueEvent, useReducedMotion, useScroll } from "motion/react";
import { Logo } from "../components/brand";
import { easeOutSoft } from "../components/motion";
import { QrModal } from "../features/entrada/qr-modal";
import { BraceletScroll } from "../features/landing/bracelet-scroll";
import { Faq } from "../features/landing/faq";
import { PriceAndSpecs, Validation } from "../features/landing/facts";
import { Family } from "../features/landing/family";
import { Hero } from "../features/landing/hero";
import { UseCases } from "../features/landing/use-cases";
import { onAnchorClick } from "../features/landing/scroll-to";
import { useStaticHandoff } from "../features/landing/handoff";
import { platformEntry } from "../features/onboarding/session-gate";
import { getBoot } from "../lib/session";

const LINKS = [
  { href: "#como-funciona", label: "Como funciona" },
  { href: "#casos", label: "Casos de uso" },
  { href: "#familia", label: "Para a família" },
  { href: "#duvidas", label: "Dúvidas" },
];

/** Floating pill nav: sits in place at the top, then sticks and gets a shadow once the page scrolls. */
function Nav() {
  const reduce = useReducedMotion();
  const handoff = useStaticHandoff(); // the static first paint already shows the nav in place
  const noIntro = reduce || handoff;
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, "change", (v) => setScrolled(v > 24));
  return (
    <header className="pointer-events-none sticky top-0 z-40 flex justify-center px-4 pt-4 md:pt-6">
      <motion.nav
        initial={noIntro ? false : { opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: easeOutSoft }}
        className={`pointer-events-auto flex items-center gap-6 rounded-full border border-rule bg-white/90 py-2 pr-2 pl-5 backdrop-blur-md transition-shadow duration-300 md:gap-10 md:pl-6 ${
          scrolled ? "shadow-[0_12px_40px_rgba(29,23,41,0.12)]" : "shadow-[0_8px_30px_rgba(29,23,41,0.06)]"
        }`}
      >
        <a href="#topo" onClick={onAnchorClick} aria-label="Nolie, início">
          <Logo size={24} textSize={19} />
        </a>
        <div className="hidden items-center gap-7 md:flex">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} onClick={onAnchorClick} className="text-[15px] leading-5 text-ink-muted transition-colors hover:text-ink">
              {l.label}
            </a>
          ))}
        </div>
        <Link
          to={platformEntry()}
          className="rounded-full bg-ink px-4 py-2.5 text-[15px] leading-5 font-medium whitespace-nowrap text-white transition-transform duration-200 ease-out-soft hover:-translate-y-0.5 active:scale-[0.98]"
        >
          Entrar na plataforma
        </Link>
      </motion.nav>
    </header>
  );
}

/**
 * In evaluator mode the phone becomes the wristband only after the signup (its "Pronto" screen pairs it), so
 * the "Simular no celular" buttons give way to "Entrar na plataforma".
 */
const signupFirst = () => getBoot().required;

const finalButton =
  "rounded-full bg-ink px-7 py-4 text-[17px] leading-[22px] font-medium text-white transition-transform duration-200 ease-out-soft hover:-translate-y-0.5 active:scale-[0.98]";

/** What it does not do yet, said plainly in the page (the same facts as llms.txt), with the privacy and terms links. */
const LIMITS = [
  { t: "Não substitui o SAMU.", d: "Se ninguém da família confirmar, ela orienta a ligar para o 192. Em emergência, ligue para o 192." },
  { t: "Só funciona em casa.", d: "A pulseira usa o Wi-Fi de casa. Fora de casa, ela ainda não consegue avisar ninguém." },
  { t: "Ainda não dura vários dias.", d: "A bateria é pequena e ainda estamos medindo nos testes. Por enquanto, o combinado é carregar todo dia." },
  { t: "Escuta, mas não guarda o áudio.", d: "Ela ouve enquanto está ligada para entender remédios, consultas e como ele está. O áudio não fica guardado; a família vê só o que virou recado." },
];

function Limits() {
  return (
    <section id="limites" className="bg-white px-4 pb-24 md:px-10 lg:px-16">
      <div className="mx-auto max-w-[1312px] border-t border-rule pt-16">
        <h2 className="text-[32px] leading-[36px] font-bold tracking-[-0.03em] text-ink md:text-[40px] md:leading-[44px]">
          O que ela <span className="font-serif font-normal text-primary-strong italic">ainda não faz.</span>
        </h2>
        <ul className="mt-10 grid grid-cols-1 gap-x-12 gap-y-8 md:grid-cols-2">
          {LIMITS.map((l) => (
            <li key={l.t}>
              <p className="text-[19px] leading-[26px] font-semibold text-ink">{l.t}</p>
              <p className="mt-2 max-w-[560px] text-[17px] leading-[26px] text-ink-muted">{l.d}</p>
            </li>
          ))}
        </ul>
        <p className="mt-10 text-[15px] leading-[22px] text-ink-muted">
          Dados sintéticos e imagens geradas por IA nesta demonstração. Leia a{" "}
          <a href="/privacidade" className="text-ink underline underline-offset-4">Política de privacidade</a> e os{" "}
          <a href="/termos" className="text-ink underline underline-offset-4">Termos de serviço</a>.
        </p>
      </div>
    </section>
  );
}

function FinalCta({ onOpenQr }: { onOpenQr: () => void }) {
  const reduce = useReducedMotion();
  return (
    <section className="bg-paper px-4 pt-[120px] pb-24 md:px-10">
      <motion.div
        className="mx-auto flex max-w-[1000px] flex-col items-center gap-6 text-center"
        initial={reduce ? false : { opacity: 0, y: 30 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.8, ease: easeOutSoft }}
      >
        <h2 className="text-[48px] leading-[50px] font-bold tracking-[-0.045em] text-ink md:text-[80px] md:leading-[80px]">
          Sem a pulseira na mão? <span className="font-serif font-normal text-primary-strong italic">Simule no celular.</span>
        </h2>
        <p className="max-w-[620px] text-[19px] leading-7 text-ink-muted">
          Tudo aqui funciona na pulseira de verdade, e é nela que a Nolie deve ser usada. Para testar agora, o celular simula a pulseira: jogue no sofá e veja o alerta chegar no painel.
        </p>
        {signupFirst() ? (
          <Link to={platformEntry()} className={finalButton}>
            Entrar na plataforma
          </Link>
        ) : (
          <button type="button" onClick={onOpenQr} className={finalButton}>
            Simular no celular
          </button>
        )}
      </motion.div>
    </section>
  );
}

export default function Landing() {
  const [qrOpen, setQrOpen] = useState(false);
  const navigate = useNavigate();
  const openQr = () => setQrOpen(true);
  return (
    <div id="topo" className="min-h-screen overflow-x-clip bg-paper text-ink">
      <Nav />
      <main className="-mt-[76px] md:-mt-[84px]">
        <div className="pt-[76px] md:pt-[84px]">
          <Hero onOpenQr={openQr} entry={signupFirst() ? platformEntry() : undefined} />
        </div>
        <UseCases />
        <BraceletScroll />
        <Validation />
        <Family onOpenPanel={() => navigate(platformEntry())} />
        <PriceAndSpecs />
        <Faq />
        <Limits />
        <FinalCta onOpenQr={openQr} />
      </main>
      <footer className="border-t border-rule bg-paper px-4 py-5 md:px-16">
        <p className="text-[13px] leading-[18px] text-ink-muted">
          Dados sintéticos. Imagens geradas por IA. Não substitui o 192.{" "}
          <a href="/privacidade" className="underline">Política de privacidade</a> · <a href="/termos" className="underline">Termos de serviço</a>
        </p>
      </footer>
      <QrModal open={qrOpen} onClose={() => setQrOpen(false)} />
    </div>
  );
}
