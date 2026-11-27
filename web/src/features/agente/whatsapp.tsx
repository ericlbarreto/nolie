import { WhatsAppIcon } from "../../components/brand";
import { AGENT_WHATSAPP, agentWhatsAppLink } from "../../lib/api";
import { ChatIcon } from "./ui";

const WA_GREEN = "bg-[#1F8F4E] hover:bg-[#18773F]";

/** "Abrir no WhatsApp": a real link when the agent's number is set, nothing otherwise. */
export function WhatsAppButton({ text, className = "" }: { text?: string; className?: string }) {
  const href = agentWhatsAppLink(text);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center justify-center gap-2 rounded-md px-[18px] py-[11px] text-sm leading-5 font-medium whitespace-nowrap text-white transition-colors duration-200 ${WA_GREEN} ${className}`}
    >
      <WhatsAppIcon size={18} />
      Abrir no WhatsApp
    </a>
  );
}

/**
 * The family talks to the agent where they already are: WhatsApp. This card says so, and keeps the chat here as
 * the second way in. Both land in the same conversations.
 */
export function WhatsAppCard({ onChat }: { onChat: () => void }) {
  return (
    <section aria-labelledby="whatsapp-title" className="flex flex-col gap-4 rounded-lg bg-primary-soft p-6">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#1F8F4E] text-white">
          <WhatsAppIcon size={22} />
        </span>
        <h2 id="whatsapp-title" className="text-[20px] leading-[26px] font-semibold text-ink md:text-lg md:leading-7 md:tracking-[-0.015em]">
          Fale com o agente no WhatsApp
        </h2>
      </div>
      <p className="text-sm leading-[22px] text-ink">
        Mande uma mensagem ou um áudio, como faria com alguém da família. O agente responde sobre o dia do Seu José, divide as tarefas e avisa quem precisa saber.
      </p>
      <p className="text-[13px] leading-[18px] text-ink-muted">As conversas do WhatsApp e daqui ficam juntas na lista abaixo.</p>
      <div className="flex flex-wrap gap-2">
        <WhatsAppButton text="Oi! Como está o Seu José hoje?" />
        <button
          type="button"
          onClick={onChat}
          aria-haspopup="dialog"
          className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-ink/15 bg-white px-[18px] py-[11px] text-sm leading-5 font-medium whitespace-nowrap text-ink transition-colors duration-200 hover:border-ink-muted"
        >
          <ChatIcon color="currentColor" />
          Conversar aqui
        </button>
      </div>
      {!AGENT_WHATSAPP && (
        <p className="text-[13px] leading-[18px] text-ink-muted">
          O número do agente no WhatsApp ainda não foi configurado{import.meta.env.DEV ? " (VITE_AGENT_WHATSAPP)" : ""}.
        </p>
      )}
    </section>
  );
}
