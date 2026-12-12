import { useRef } from "react";
import { motion, useInView, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { CalendarCard, CallCard, NoteCard, WhatsAppNotification } from "./cards";
import { CARD_WIDTHS, responsive } from "./images";

type Case = {
  key: string;
  tag: string;
  dot: string;
  title: string;
  body: string;
  /** Base path of the photo, without the `-<width>.webp` suffix (see ./images.ts). */
  image: string;
  alt: string;
  card: (play: boolean) => React.ReactNode;
};

const CASES: Case[] = [
  {
    key: "queda",
    tag: "Queda",
    dot: "var(--color-urgent)",
    title: "Caiu e não respondeu.",
    body: "A pulseira pergunta se está tudo bem. Sem resposta, chama a família, um por vez, até alguém atender.",
    image: "/images/landing/caso-queda",
    alt: "Seu José caído no chão da sala, ao lado do sofá, com a pulseira no pulso.",
    card: () => <CallCard />,
  },
  {
    key: "remedio",
    tag: "Remédio",
    dot: "var(--color-pending)",
    title: "“O remédio da pressão tá acabando.”",
    body: "A Nolie manda no WhatsApp de cada um da família e vira tarefa, com quem vai comprar.",
    image: "/images/landing/caso-remedio",
    alt: "Seu José olha a caixa de remédio quase vazia na cozinha.",
    card: (play) => (
      <WhatsAppNotification sender="Nolie" time="9:12" play={play}>
        Seu José avisou que o remédio da pressão está acabando. Você consegue comprar?
      </WhatsAppNotification>
    ),
  },
  {
    key: "sintoma",
    tag: "Sintoma",
    dot: "var(--color-primary-strong)",
    title: "“Tô meio tonto hoje.”",
    body: "Um recado solto vira um padrão que a família consegue enxergar.",
    image: "/images/landing/caso-sintoma",
    alt: "Seu José sentado na cama, com a mão na testa.",
    card: () => (
      <NoteCard label="Agente · padrão" time="11h05" title="Tontura 3x esta semana" body="Sempre logo depois de levantar. Vale falar com o médico." dot="var(--color-primary-strong)" />
    ),
  },
  {
    key: "consulta",
    tag: "Consulta",
    dot: "#1A73E8",
    title: "“A consulta mudou pra quinta.”",
    body: "Vira evento no Google Calendar da família, com quem vai levar.",
    image: "/images/landing/caso-consulta",
    alt: "Seu José lê a carta da consulta sentado na poltrona.",
    card: () => <CalendarCard />,
  },
  {
    key: "alarme",
    tag: "Alarme falso",
    dot: "var(--color-resolved)",
    title: "“Tô bem, foi só o sofá.”",
    body: "Se ele responder, a Nolie para na hora e avisa a família no WhatsApp que está tudo bem.",
    image: "/images/landing/caso-alarme",
    alt: "Seu José ri no sofá e faz sinal de positivo.",
    card: (play) => (
      <WhatsAppNotification sender="Nolie" time="16:20" play={play}>
        Alarme cancelado. Seu José disse “tô bem, foi só o sofá”. Ninguém precisa fazer nada.
      </WhatsAppNotification>
    ),
  },
  {
    key: "rotina",
    tag: "Rotina",
    dot: "var(--color-primary-strong)",
    title: "Uma semana tranquila.",
    body: "Quem mora longe abre o painel e sabe como ele está, sem precisar ligar toda hora.",
    image: "/images/landing/caso-rotina",
    alt: "Maria e a filha olham o celular em casa, à noite.",
    card: () => (
      <NoteCard label="Painel · semana" time="domingo" title="Acordou no horário 6 de 7 dias" body="Remédio tomado todos os dias. Nenhuma queda." dot="var(--color-primary-strong)" />
    ),
  },
];

function CaseCard({ c, index }: { c: Case; index: number }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref, { once: true, margin: "-120px" });
  const col = index % 3;
  return (
    <motion.article
      ref={ref}
      className="group flex flex-col gap-[18px]"
      initial={reduce ? false : { opacity: 0, y: 60 }}
      animate={inView ? { opacity: 1, y: 0 } : undefined}
      transition={{ duration: 0.8, ease: easeOutSoft, delay: col * 0.12 }}
    >
      <div className="relative h-[460px] overflow-hidden rounded-3xl bg-primary-soft md:h-[540px]">
        <motion.img
          {...responsive(c.image, CARD_WIDTHS)}
          // The box is taller than wide (460 to 540 px) and the photo covers it, so its height decides the width needed.
          sizes="(min-width: 768px) 540px, 460px"
          alt={c.alt}
          loading="lazy"
          className="size-full object-cover transition-transform duration-[900ms] ease-out-soft group-hover:scale-[1.05]"
          initial={reduce ? false : { scale: 1.18 }}
          animate={inView ? { scale: 1 } : undefined}
          transition={{ duration: 1.6, ease: easeOutSoft, delay: col * 0.12 }}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/25 to-transparent" />
        <motion.div
          className="absolute inset-x-4 bottom-4"
          initial={reduce ? false : { opacity: 0, y: 40, scale: 0.94 }}
          animate={inView ? { opacity: 1, y: 0, scale: 1 } : undefined}
          transition={{ type: "spring", stiffness: 160, damping: 18, delay: 0.55 + col * 0.12 }}
        >
          <div className="transition-transform duration-300 ease-out-soft group-hover:-translate-y-1.5">{c.card(inView)}</div>
        </motion.div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: c.dot }} />
          <span className="text-[13px] leading-4 font-semibold text-ink">{c.tag}</span>
        </span>
        <h3 className="text-[24px] leading-[30px] font-semibold tracking-[-0.02em] text-ink">{c.title}</h3>
        <p className="text-[17px] leading-6 text-ink-muted">{c.body}</p>
      </div>
    </motion.article>
  );
}

export function UseCases() {
  const reduce = useReducedMotion();
  return (
    <section id="casos" className="bg-paper px-4 py-24 md:px-10 lg:px-16 lg:py-[120px]">
      <div className="mx-auto flex max-w-[1312px] flex-col items-center gap-14">
        <motion.div
          className="flex flex-col items-center gap-4 text-center"
          initial={reduce ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.8, ease: easeOutSoft }}
        >
          <h2 className="text-[48px] leading-[50px] font-bold tracking-[-0.04em] text-ink md:text-[72px] md:leading-[72px]">
            Ele fala.
            <br />
            <span className="font-serif font-normal text-primary-strong italic">A Nolie cuida do resto.</span>
          </h2>
          <p className="max-w-[640px] text-[19px] leading-7 text-ink-muted">
            Seu José toca na pulseira e fala do jeito dele. A Nolie entende, anota e avisa quem precisa saber.
          </p>
        </motion.div>
        <div className="grid w-full grid-cols-1 gap-x-8 gap-y-14 md:grid-cols-2 xl:grid-cols-3">
          {CASES.map((c, i) => (
            <CaseCard key={c.key} c={c} index={i} />
          ))}
        </div>
      </div>
    </section>
  );
}
