import { Reveal, Stagger, StaggerItem } from "../../components/motion";

const steps = [
  { n: "1", title: "Percebe a queda", body: "A pulseira sente a queda livre, o impacto e a falta de movimento depois." },
  { n: "2", title: "Pergunta se está tudo bem", body: "A IA ouve a resposta. Se ele disser que está bem, nada de alarme falso." },
  { n: "3", title: "Chama até alguém responder", body: "WhatsApp, depois ligação, depois a orientação de ligar para o SAMU 192." },
  {
    n: "+",
    title: "Um agente para a família",
    body: 'A pulseira escuta o dia todo. Ele diz "o remédio tá acabando". O agente anota, avisa a família e mostra as farmácias perto.',
  },
];

/** Decorative QR glyph from the design (desktop "Como funciona" column). */
function QrGlyph() {
  return (
    <svg width="44" height="44" viewBox="0 0 25 25" aria-hidden className="shrink-0">
      <path d="M0 0h7v7H0zM18 0h7v7h-7zM0 18h7v7H0z" fill="#FFFFFF" />
      <path
        d="M2 2h3v3H2zM20 2h3v3h-3zM2 20h3v3H2zM9 1h2v2H9zM12 4h2v2h-2zM9 9h3v2H9zM14 9h2v4h-2zM18 10h3v2h-3zM10 14h2v3h-2zM13 18h3v2h-3zM18 15h2v3h-2zM21 20h3v3h-3zM9 21h2v3H9zM16 21h2v2h-2z"
        fill="var(--color-ink)"
      />
    </svg>
  );
}

export function ComoFunciona({ onOpenQr }: { onOpenQr: () => void }) {
  return (
    <section
      id="como-funciona"
      aria-labelledby="como-funciona-title"
      className="scroll-mt-4 px-5 pt-2 pb-8 md:mx-auto md:flex md:max-w-[1440px] md:flex-col md:gap-10 md:px-14 md:py-16 lg:flex-row lg:items-start lg:gap-14"
    >
      <Reveal className="flex flex-col border-b border-ink pb-4 md:w-[300px] md:shrink-0 md:gap-4 md:border-b-0 md:pb-0">
        <h2
          id="como-funciona-title"
          className="text-[28px] leading-[1.15] font-semibold tracking-[-0.02em] text-ink md:text-[32px] md:leading-[38px]"
        >
          Como funciona
        </h2>
        <button
          type="button"
          onClick={onOpenQr}
          className="group hidden items-center gap-3.5 pt-2 text-left md:flex"
          aria-label="Mostrar o código para simular a pulseira no celular"
        >
          <span className="flex size-16 shrink-0 items-center justify-center rounded-[6px] bg-ink transition-transform duration-200 ease-out-soft group-hover:-translate-y-0.5 group-active:scale-[0.98]">
            <QrGlyph />
          </span>
          <span className="text-[14px] leading-5 text-ink-muted transition-colors duration-200 group-hover:text-ink">
            Sem a pulseira por perto? Aponte a câmera: o celular simula a pulseira do Seu José.
          </span>
        </button>
      </Reveal>

      <Stagger gap={0.08} className="flex flex-col md:grow md:basis-0 md:border-t md:border-ink">
        {steps.map((s) => (
          <StaggerItem key={s.n} className="flex gap-4 border-b border-rule py-[18px] md:gap-6">
            <span className="w-5 shrink-0 text-[17px] leading-6 font-semibold text-ink md:w-8 md:text-[18px] md:leading-[26px]">
              {s.n}
            </span>
            <div className="flex flex-col gap-1 md:grow md:flex-row md:gap-6">
              <h3 className="text-[17px] leading-6 font-semibold text-ink md:w-[200px] md:shrink-0 md:text-[18px] md:leading-[26px] xl:w-[280px]">
                {s.title}
              </h3>
              <p className="text-[15px] leading-[22px] text-ink-muted md:grow md:basis-0 md:text-[16px] md:leading-6">{s.body}</p>
            </div>
          </StaggerItem>
        ))}
      </Stagger>
    </section>
  );
}
