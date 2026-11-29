import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { easeOutSoft } from "../../components/motion";

const QUESTIONS: { q: string; a: string }[] = [
  {
    q: "Preciso da pulseira para testar?",
    a: "A Nolie foi feita para a pulseira, e tudo funciona nela: a escuta, a detecção de queda e o botão para dizer que está tudo bem. Para testar sem ela, o seu celular simula a pulseira com o microfone e os sensores de movimento dele.",
  },
  {
    q: "Ela fica ouvindo o tempo todo?",
    a: "Sim, ela escuta enquanto está ligada, para entender quando ele fala de um remédio, de uma consulta ou de como está se sentindo. O áudio não fica guardado; a família vê o que virou recado.",
  },
  {
    q: "E se for alarme falso?",
    a: "A pulseira apita e pergunta na tela se está tudo bem. Se ele apertar o botão ou disser “tô bem”, o alerta para e ninguém é incomodado.",
  },
  {
    q: "Precisa de celular por perto?",
    a: "Não. A pulseira usa o Wi-Fi de casa. Fora de casa, ela ainda não consegue avisar ninguém.",
  },
  {
    q: "Quem recebe os avisos?",
    a: "Os familiares que vocês cadastrarem, na ordem que vocês montarem: mensagem no WhatsApp, ligação, ou os dois.",
  },
  {
    q: "A Nolie substitui o SAMU?",
    a: "Não. Se ninguém da família confirmar, ela orienta a ligar para o 192. Em emergência, ligue para o 192.",
  },
  {
    q: "Quanto tempo dura a bateria?",
    a: "Ainda estamos medindo nos testes. A bateria é pequena, então por enquanto o combinado é carregar todo dia.",
  },
];

function Item({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-rule">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-6 py-[22px] text-left">
        <span className="text-[19px] leading-[26px] font-medium text-ink">{q}</span>
        <motion.span animate={{ rotate: open ? 45 : 0 }} transition={{ duration: 0.25, ease: easeOutSoft }} className="text-[26px] leading-6 text-[#8E879B]">
          +
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.p
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3, ease: easeOutSoft }}
            className="overflow-hidden pr-10 text-[17px] leading-[26px] text-ink-muted"
          >
            <span className="block pb-6">{a}</span>
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Faq() {
  const half = Math.ceil(QUESTIONS.length / 2);
  return (
    <section id="duvidas" className="bg-white px-4 py-24 md:px-10 lg:px-16 lg:py-[120px]">
      <div className="mx-auto flex max-w-[1312px] flex-col items-center gap-12">
        <h2 className="text-center text-[44px] leading-[46px] font-bold tracking-[-0.04em] text-ink md:text-[56px] md:leading-[58px]">
          Perguntas, <span className="font-serif font-normal text-primary-strong italic">respondidas.</span>
        </h2>
        <div className="grid w-full grid-cols-1 gap-x-6 md:grid-cols-2">
          <div>{QUESTIONS.slice(0, half).map((x) => <Item key={x.q} {...x} />)}</div>
          <div>{QUESTIONS.slice(half).map((x) => <Item key={x.q} {...x} />)}</div>
        </div>
      </div>
    </section>
  );
}
