import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { WhatsAppIcon } from "../../components/brand";
import { easeOutSoft } from "../../components/motion";
import { agentWhatsAppLink } from "../../lib/api";
import { useAgenteUi } from "../agente/provider";
import { useFocusTrap } from "../agente/use-focus-trap";
import { ChatIcon, CloseIcon } from "../agente/ui";

const REMEMBER_KEY = "nolie-conversar-v1";
type Way = "whatsapp" | "aqui";

function remembered(): Way | null {
  try {
    const v = localStorage.getItem(REMEMBER_KEY);
    return v === "whatsapp" || v === "aqui" ? v : null;
  } catch {
    return null;
  }
}
function remember(way: Way) {
  try {
    localStorage.setItem(REMEMBER_KEY, way);
  } catch {
    /* private window: the choice is simply asked again next time */
  }
}

const FIRST_MESSAGE = "Oi! Como está o Seu José hoje?";

/**
 * One button to talk to the agent. It always asks where (WhatsApp or here) and can remember the answer on this device;
 * without the agent's WhatsApp number the WhatsApp option is shown but unavailable.
 */
export function ConversarButton({ className = "" }: { className?: string }) {
  const { openChat } = useAgenteUi();
  const [open, setOpen] = useState(false);
  const wa = agentWhatsAppLink(FIRST_MESSAGE);

  const start = () => {
    const way = remembered();
    if (way === "aqui") return openChat();
    if (way === "whatsapp" && wa) return void window.open(wa, "_blank", "noopener");
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={start}
        className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-md bg-ink px-[18px] py-[11px] text-sm leading-5 font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#2C2440] ${className}`}
      >
        <ChatIcon />
        Conversar com o agente
      </button>
      <WayModal open={open} whatsapp={wa} onClose={() => setOpen(false)} onHere={() => openChat()} />
    </>
  );
}

function WayModal({ open, whatsapp, onClose, onHere }: { open: boolean; whatsapp?: string; onClose: () => void; onHere: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const [keep, setKeep] = useState(false);
  useFocusTrap(panel, open);
  const pick = (way: Way) => {
    if (keep) remember(way);
    onClose();
    if (way === "aqui") onHere();
  };
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center bg-ink/55 px-4 pt-[12vh]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          onKeyDown={(e) => e.key === "Escape" && onClose()}
        >
          <motion.div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby="conversar-title"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.25, ease: easeOutSoft }}
            onClick={(e) => e.stopPropagation()}
            className="flex w-full max-w-[640px] flex-col gap-6 rounded-[20px] bg-white p-6 shadow-[0_24px_60px_rgba(29,23,41,0.25)] md:p-7"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] leading-4 font-semibold tracking-[0.06em] text-primary-strong">✦ CONVERSAR COM O AGENTE</span>
                <h2 id="conversar-title" className="text-2xl leading-[30px] font-semibold tracking-[-0.015em] text-ink">Onde você quer falar com ele?</h2>
              </div>
              <button type="button" aria-label="Fechar" onClick={onClose} className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-paper text-ink hover:bg-rule">
                <CloseIcon />
              </button>
            </div>
            <div className="flex flex-col gap-3.5 md:flex-row">
              {whatsapp ? (
                <a
                  href={whatsapp}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => pick("whatsapp")}
                  className="flex flex-1 flex-col gap-3.5 rounded-[14px] border-[1.5px] border-[#1F8F4E] bg-[#F2FAF5] p-5 transition-colors hover:bg-[#E7F5EC]"
                >
                <span className="flex size-10 items-center justify-center rounded-xl bg-[#1F8F4E] text-white">
                  <WhatsAppIcon size={22} />
                </span>
                <span className="flex flex-1 flex-col gap-1.5">
                  <span className="text-[17px] leading-[22px] font-semibold text-ink">Pelo WhatsApp</span>
                  <span className="text-sm leading-5 text-ink-muted">Abre a conversa com o número do agente no seu WhatsApp. Bom para o celular e para mandar áudio.</span>
                </span>
                <span className="rounded-lg bg-[#1F8F4E] px-4 py-2.5 text-center text-sm leading-[18px] font-semibold text-white">Abrir no WhatsApp ↗</span>
              </a>
              ) : (
                <div aria-disabled="true" className="flex flex-1 flex-col gap-3.5 rounded-[14px] border-[1.5px] border-dashed border-rule bg-paper p-5">
                  <span className="flex size-10 items-center justify-center rounded-xl bg-rule text-ink-muted">
                    <WhatsAppIcon size={22} />
                  </span>
                  <span className="flex flex-1 flex-col gap-1.5">
                    <span className="text-[17px] leading-[22px] font-semibold text-ink-muted">Pelo WhatsApp</span>
                    <span className="text-sm leading-5 text-ink-muted">O número do agente ainda não foi configurado neste ambiente.</span>
                  </span>
                  <span className="rounded-lg bg-rule px-4 py-2.5 text-center text-sm leading-[18px] font-semibold text-ink-muted">Indisponível</span>
                </div>
              )}
              <button type="button" onClick={() => pick("aqui")} className="flex flex-1 cursor-pointer flex-col gap-3.5 rounded-[14px] border-[1.5px] border-rule bg-white p-5 text-left transition-colors hover:border-ink-muted">
                <span className="flex size-10 items-center justify-center rounded-xl bg-primary-soft text-[18px] font-semibold text-primary-strong">✦</span>
                <span className="flex flex-1 flex-col gap-1.5">
                  <span className="text-[17px] leading-[22px] font-semibold text-ink">Aqui na plataforma</span>
                  <span className="text-sm leading-5 text-ink-muted">Conversa nesta tela, sem sair do Painel.</span>
                </span>
                <span className="rounded-lg bg-ink px-4 py-2.5 text-center text-sm leading-[18px] font-semibold text-white">Conversar aqui →</span>
              </button>
            </div>
            <label className="flex cursor-pointer items-center gap-2 border-t border-[#F0EDF4] pt-4 text-[13px] leading-4 text-ink-muted">
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="size-4 accent-[#1D1729]" />
              Lembrar minha escolha neste aparelho
            </label>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
