import { motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { WhatsAppGlyph } from "./cards";

/**
 * WhatsApp on an iPhone, as Maria sees it: a one-to-one chat with the Nolie agent (a business number, not a group),
 * light header, beige wallpaper, tails on bubbles, blue ticks.
 */

const SF = '-apple-system, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif';
const BLUE = "#007AFF";
const TICK = "#53BDEB";
const WALLPAPER =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'%3E%3Cg fill='none' stroke='%23d8cfc2' stroke-width='1.2' opacity='.55'%3E%3Ccircle cx='18' cy='20' r='7'/%3E%3Cpath d='M70 14l8 8-8 8-8-8z'/%3E%3Cpath d='M100 60c0-6 8-6 8 0s-8 10-8 10-8-4-8-10 8-6 8 0'/%3E%3Crect x='14' y='72' width='16' height='12' rx='3'/%3E%3Cpath d='M56 96l6-10 6 10z'/%3E%3Cpath d='M40 46c6 0 6 8 12 8'/%3E%3C/g%3E%3C/svg%3E\")";

function Ticks() {
  return (
    <svg width="16" height="11" viewBox="0 0 16 11" aria-label="lida">
      <path d="M1 6l3 3 6-7M6 9l1 1 7-8" fill="none" stroke={TICK} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Bubble with the little tail at the top corner, like WhatsApp draws the first message of a run. */
function Bubble({ me = false, children, time }: { me?: boolean; children: React.ReactNode; time: string }) {
  const bg = me ? "#D9FDD3" : "#FFFFFF";
  return (
    <div className={`relative flex ${me ? "justify-end pr-1.5" : "pl-1.5"}`}>
      <div className="relative max-w-[268px] rounded-[10px] px-2 pt-1.5 pb-1 shadow-[0_1px_0.5px_rgba(11,20,26,0.13)]" style={{ background: bg }}>
        <svg
          className={`absolute top-0 ${me ? "-right-[7px]" : "-left-[7px]"}`}
          width="8"
          height="13"
          viewBox="0 0 8 13"
          aria-hidden
          style={me ? undefined : { transform: "scaleX(-1)" }}
        >
          <path d="M0 0h8L1.5 9.5C1 10.3 0 10 0 9z" fill={bg} />
        </svg>
        {children}
        <span className="float-right mt-1 ml-2 flex translate-y-0.5 items-center gap-1 text-[11px] leading-[15px] text-[#667781]">
          {time}
          {me && <Ticks />}
        </span>
      </div>
    </div>
  );
}

const body = "text-[15px] leading-[20px] text-[#111B21]";

const WAVE = [4, 8, 14, 6, 18, 10, 4, 12, 20, 8, 14, 6, 4, 10, 16, 8, 12, 4, 6, 14, 10, 4, 8, 6, 4];

function VoiceNote() {
  const reduce = useReducedMotion();
  return (
    <div className="flex items-center gap-2.5 py-1 pr-1">
      <span className="relative shrink-0">
        <span className="flex size-[42px] items-center justify-center rounded-full bg-[#DFE5E7] text-[15px] font-semibold text-[#54656F]">J</span>
        <span className="absolute -right-1 -bottom-0.5 flex size-4 items-center justify-center rounded-full bg-white">
          <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden>
            <rect x="9" y="3" width="6" height="11" rx="3" fill={TICK} />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke={TICK} strokeWidth="2.4" strokeLinecap="round" fill="none" />
          </svg>
        </span>
      </span>
      <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden className="shrink-0">
        <path d="M1 1.5v13a1 1 0 0 0 1.5.9l10.5-6.5a1 1 0 0 0 0-1.8L2.5.6A1 1 0 0 0 1 1.5z" fill="#54656F" />
      </svg>
      <span className="flex flex-col gap-1">
        <span className="flex h-5 items-center gap-[2px]">
          <span className="mr-0.5 size-2.5 rounded-full bg-[#34B7F1]" />
          {WAVE.map((h, i) => (
            <motion.span
              key={i}
              className="w-[2.5px] rounded-full bg-[#B3BBBF]"
              style={{ height: h }}
              animate={reduce ? undefined : { scaleY: [1, 0.5, 1] }}
              transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.04, ease: "easeInOut" }}
            />
          ))}
        </span>
        <span className="text-[11px] leading-[13px] text-[#667781]">0:07</span>
      </span>
    </div>
  );
}

function StatusBar() {
  return (
    <div className="flex items-center justify-between px-7 pt-3.5 pb-1 text-[15px] font-semibold text-black">
      <span>14:33</span>
      <span className="flex items-center gap-1.5">
        <svg width="17" height="11" viewBox="0 0 17 11" aria-hidden>
          <rect x="0" y="7" width="3" height="4" rx="0.7" fill="#000" />
          <rect x="4.5" y="5" width="3" height="6" rx="0.7" fill="#000" />
          <rect x="9" y="2.5" width="3" height="8.5" rx="0.7" fill="#000" />
          <rect x="13.5" y="0" width="3" height="11" rx="0.7" fill="#000" />
        </svg>
        <svg width="15" height="11" viewBox="0 0 15 11" aria-hidden>
          <path d="M7.5 2.2c2.2 0 4.2.8 5.7 2.2l1.1-1.2A9.8 9.8 0 0 0 7.5.5 9.8 9.8 0 0 0 .7 3.2l1.1 1.2a8.2 8.2 0 0 1 5.7-2.2zm0 3.3c1.3 0 2.5.5 3.4 1.3l1.1-1.2a6.6 6.6 0 0 0-9 0l1.1 1.2c.9-.8 2.1-1.3 3.4-1.3zm0 3.3c.5 0 1 .2 1.3.5L7.5 10.8 6.2 9.3c.3-.3.8-.5 1.3-.5z" fill="#000" />
        </svg>
        <span className="relative flex h-[12px] w-[25px] items-center rounded-[3.5px] border border-black/40 p-[1.5px]">
          <span className="h-full w-[78%] rounded-[2px] bg-black" />
          <span className="absolute -right-[3px] h-1 w-[1.5px] rounded-r bg-black/40" />
        </span>
      </span>
    </div>
  );
}

function Header() {
  return (
    <div className="flex items-center gap-2 border-b border-black/10 bg-[#F6F6F6]/95 px-2 pb-2 backdrop-blur">
      <span className="flex items-center" style={{ color: BLUE }}>
        <svg width="12" height="20" viewBox="0 0 12 20" aria-hidden>
          <path d="M10 2L2 10l8 8" stroke="currentColor" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="ml-1 text-[17px] leading-5">12</span>
      </span>
      <span className="flex size-9 items-center justify-center rounded-full bg-gradient-to-br from-[#C9B6F2] to-[#8E6CD9] text-[14px] font-semibold text-white">N</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-1 truncate text-[16px] leading-5 font-semibold text-black">
          Nolie
          <svg width="14" height="14" viewBox="0 0 24 24" aria-label="conta comercial verificada">
            <path d="M12 1.5l2.6 2 3.3-.2.9 3.2 2.8 1.8-1.2 3.1 1.2 3.1-2.8 1.8-.9 3.2-3.3-.2-2.6 2-2.6-2-3.3.2-.9-3.2-2.8-1.8 1.2-3.1-1.2-3.1 2.8-1.8.9-3.2 3.3.2z" fill="#25D366" />
            <path d="M8 12.3l2.6 2.6L16.2 9" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className="truncate text-[12px] leading-4 text-[#8A8A8E]">agente do Seu José · conta comercial</span>
      </span>
      <span className="flex items-center gap-5 pr-2" style={{ color: BLUE }}>
        <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden>
          <rect x="1" y="1" width="15" height="14" rx="3.5" stroke="currentColor" strokeWidth="1.8" fill="none" />
          <path d="M16.5 6l6-3.5v11l-6-3.5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinejoin="round" />
        </svg>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
          <path d="M6.6 3.5l3 3.2-1.8 2.4a11 11 0 0 0 7.1 7.1l2.4-1.8 3.2 3-1.6 2.6C11.2 20.8 3.2 12.8 4 6.1l2.6-2.6z" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinejoin="round" />
        </svg>
      </span>
    </div>
  );
}

function InputBar() {
  return (
    <div className="flex items-center gap-3 border-t border-black/5 bg-[#F6F6F6] px-3 pt-2 pb-7" style={{ color: BLUE }}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
        <path d="M10 3v14M3 10h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="flex h-9 flex-1 items-center rounded-full border border-black/10 bg-white px-3.5 text-[15px] text-[#8A8A8E]">Mensagem</span>
      <svg width="22" height="18" viewBox="0 0 24 20" aria-hidden>
        <path d="M2 6.5A2.5 2.5 0 0 1 4.5 4H7l1.5-2h7L17 4h2.5A2.5 2.5 0 0 1 22 6.5v9a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 15.5z" stroke="currentColor" strokeWidth="1.8" fill="none" />
        <circle cx="12" cy="11" r="3.6" stroke="currentColor" strokeWidth="1.8" fill="none" />
      </svg>
      <svg width="16" height="22" viewBox="0 0 16 22" aria-hidden>
        <rect x="4" y="1" width="8" height="13" rx="4" stroke="currentColor" strokeWidth="1.8" fill="none" />
        <path d="M1 10a7 7 0 0 0 14 0M8 17v4" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function Phone() {
  const reduce = useReducedMotion();
  const item = {
    hidden: reduce ? { opacity: 1 } : { opacity: 0, y: 14 },
    show: { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 220, damping: 22 } },
  };
  return (
    <motion.div
      className="relative w-[340px] shrink-0 rounded-[56px] bg-[#1b1b1d] p-[11px] shadow-[0_40px_80px_rgba(0,0,0,0.5),inset_0_0_0_2px_#3a3a3c] md:w-[380px]"
      initial={reduce ? false : { opacity: 0, y: 60, rotate: 4 }}
      whileInView={{ opacity: 1, y: 0, rotate: 0 }}
      viewport={{ once: true, margin: "-120px" }}
      transition={{ duration: 1, ease: easeOutSoft }}
      style={{ fontFamily: SF }}
    >
      <div className="relative flex h-[700px] flex-col overflow-hidden rounded-[46px] bg-[#F6F6F6] md:h-[760px]">
        {/* Dynamic Island */}
        <span className="absolute top-2.5 left-1/2 z-10 h-[30px] w-[110px] -translate-x-1/2 rounded-full bg-black" />
        <StatusBar />
        <Header />
        <motion.div
          className="flex flex-1 flex-col gap-1.5 px-2 py-3"
          style={{ backgroundColor: "#EFEAE2", backgroundImage: WALLPAPER }}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, margin: "-160px" }}
          variants={{ hidden: {}, show: { transition: { staggerChildren: 0.6, delayChildren: 0.6 } } }}
        >
          <motion.div variants={item} className="mb-1 flex justify-center">
            <span className="rounded-lg bg-white/90 px-2.5 py-1 text-[12px] leading-4 font-medium text-[#54656F] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)]">Hoje</span>
          </motion.div>
          <motion.div variants={item}>
            <Bubble time="09:12">
              <VoiceNote />
              <span className={body}>
                Maria, o Seu José disse: “o remédio da pressão tá acabando”. <b>Você consegue comprar?</b>
              </span>
            </Bubble>
          </motion.div>
          <motion.div variants={item}>
            <Bubble me time="09:20">
              <span className={body}>Eu compro na volta do trabalho</span>
            </Bubble>
          </motion.div>
          <motion.div variants={item}>
            <Bubble time="10:41">
              <span className={body}>Combinado! Avisei o Pedro e a Ana que você compra. E a consulta mudou: já coloquei no Google Calendar da família.</span>
              <span className="mt-1.5 flex gap-2 rounded-md bg-[#F0F2F5] p-2">
                <span className="w-[3px] shrink-0 rounded bg-[#1A73E8]" />
                <span className="flex flex-col">
                  <span className="text-[13px] leading-4 font-semibold text-[#111B21]">Consulta · cardiologista</span>
                  <span className="text-[12px] leading-4 text-[#667781]">qui., 19 de nov. · 15:00</span>
                </span>
              </span>
            </Bubble>
          </motion.div>
          <motion.div variants={item}>
            <Bubble time="14:33">
              <span className={body}>
                🔴 <b>Possível queda na sala.</b> Seu José não respondeu à pulseira. Estou ligando para o Pedro agora.
              </span>
            </Bubble>
          </motion.div>
          <motion.div variants={item}>
            <Bubble me time="14:34">
              <span className={body}>Tô indo pra lá!</span>
            </Bubble>
          </motion.div>
        </motion.div>
        <InputBar />
      </div>
    </motion.div>
  );
}

const CHIPS = [
  { label: "WhatsApp", icon: <span className="flex size-[18px] items-center justify-center rounded-full bg-[#25D366]"><WhatsAppGlyph size={10} /></span> },
  { label: "Google Calendar", icon: <span className="flex size-[18px] flex-col overflow-hidden rounded bg-white"><span className="h-1.5 bg-[#1A73E8]" /></span> },
  { label: "Ligação", icon: <span className="size-[18px] rounded-full bg-[#30A46C]" /> },
  { label: "SAMU 192", icon: <span className="size-[18px] rounded-full bg-urgent" /> },
];

export function Family({ onOpenPanel }: { onOpenPanel: () => void }) {
  const reduce = useReducedMotion();
  return (
    <section id="familia" className="bg-ink px-4 py-24 md:px-10 lg:px-16 lg:py-[120px]">
      <div className="mx-auto flex max-w-[1312px] flex-col items-center gap-16 lg:flex-row lg:gap-24">
        <motion.div
          className="flex flex-col gap-5 lg:w-[560px] lg:shrink-0"
          initial={reduce ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.8, ease: easeOutSoft }}
        >
          <span className="text-[13px] leading-4 font-semibold tracking-[0.08em] text-primary uppercase">Para a família</span>
          <h2 className="text-[44px] leading-[46px] font-bold tracking-[-0.04em] text-white md:text-[56px] md:leading-[58px]">
            Quem mora longe <span className="font-serif font-normal text-primary italic">fica perto.</span>
          </h2>
          <p className="text-[19px] leading-7 text-[#CFC8DA]">
            Os avisos chegam no WhatsApp que a família já usa. Consultas vão direto para o Google Calendar. E na hora da queda, a Nolie liga.
          </p>
          <div className="pt-3">
            <button
              type="button"
              onClick={onOpenPanel}
              className="rounded-full bg-white px-6 py-3.5 text-[17px] leading-[22px] font-medium text-ink transition-transform duration-200 ease-out-soft hover:-translate-y-0.5 active:scale-[0.98]"
            >
              Ver o painel
            </button>
          </div>
          <div className="flex flex-wrap gap-2.5 pt-2">
            {CHIPS.map((c, i) => (
              <motion.span
                key={c.label}
                initial={reduce ? false : { opacity: 0, y: 10 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, ease: easeOutSoft, delay: 0.3 + i * 0.08 }}
                className="flex items-center gap-2 rounded-full bg-white/[0.08] px-3.5 py-2 text-[14px] leading-[18px] font-medium text-white"
              >
                {c.icon}
                {c.label}
              </motion.span>
            ))}
          </div>
        </motion.div>
        <div className="flex flex-1 justify-center">
          <Phone />
        </div>
      </div>
    </section>
  );
}
