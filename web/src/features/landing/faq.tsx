import { useId, useState } from "react";
import { motion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { FAQ_QUESTIONS as QUESTIONS } from "./faq-questions";

function Item({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <div className="border-b border-rule">
      {/* Question as a heading (accordion pattern): AI readers and the static text in index.html see the same h3s. */}
      <h3>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={panel} className="flex w-full items-center justify-between gap-6 py-[22px] text-left">
          <span className="text-[19px] leading-[26px] font-medium text-ink">{q}</span>
          <motion.span animate={{ rotate: open ? 45 : 0 }} transition={{ duration: 0.25, ease: easeOutSoft }} className="text-[26px] leading-6 text-[#8E879B]">
            +
          </motion.span>
        </button>
      </h3>
      {/* The answer is always in the page (crawlers and AI readers get it); closed, it is collapsed to 0 height. */}
      <div
        id={panel}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out-soft motion-reduce:transition-none ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
        inert={!open}
      >
        <p className="overflow-hidden pr-10 text-[17px] leading-[26px] text-ink-muted">
          <span className="block pb-6">{a}</span>
        </p>
      </div>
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
