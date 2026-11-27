import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import { Stagger, StaggerItem } from "../components/motion";
import { Insights } from "../features/agente/insights";
import { ConversationsCard, WhoDoesWhat } from "../features/agente/lateral";
import { NeedsSomeoneHome, RecadosHome } from "../features/agente/home-cards";
import { WhatsAppButton, WhatsAppCard } from "../features/agente/whatsapp";
import { AGENT_WHATSAPP } from "../lib/api";
import { useAgenteUi } from "../features/agente/provider";
import { recadoWeight } from "../features/agente/priority";
import { taskStatus, useAgente } from "../features/agente/state";
import { ChatIcon } from "../features/agente/ui";

/**
 * Agente home. The day in one sentence, then what needs a person, today's recados and the week. On the side, the
 * way in to the agent itself: WhatsApp first (where the family already talks), the chat here second.
 */
export default function Agente() {
  const { state } = useAgente();
  const { openChat, live } = useAgenteUi();
  const navigate = useNavigate();
  const location = useLocation();

  // "Ver todos" on the Painel's insights card links to /agente#insights. The router does not scroll to a hash,
  // and the cards above change height when the server's data arrives, so scroll once the screen has its data.
  const ready = !live.enabled || live.loaded || live.error;
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (location.hash !== "#insights" || !ready || scrolledFor.current === location.key) return;
    // Marked inside the timer: StrictMode runs this effect twice and the first cleanup cancels the first timer.
    const t = window.setTimeout(() => {
      scrolledFor.current = location.key;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById("insights")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }, 150);
    return () => window.clearTimeout(t);
  }, [location.hash, location.key, ready]);

  // With the server's data the sentence is counted from it; the demo fixtures keep their own text.
  const open = state.tasks.filter((t) => taskStatus(t) === "open").length;
  const waiting = state.recados.filter((r) => recadoWeight(r) >= 2).length;
  const n = state.recados.length;
  const sentence = live.loaded
    ? n === 0 && state.tasks.length === 0
      ? "Nada por enquanto. Quando o Seu José falar na pulseira, o recado aparece aqui."
      : `Hoje o Seu José mandou ${n} ${n === 1 ? "recado" : "recados"}. ${open === 0 && waiting === 0 ? "Nada está esperando ninguém." : [open > 0 ? `${open} ${open === 1 ? "tarefa está" : "tarefas estão"} sem responsável` : "", waiting > 0 ? `${waiting} ${waiting === 1 ? "recado espera" : "recados esperam"} a conferência de uma pessoa` : ""].filter(Boolean).join(" e ") + "."}`
    : live.enabled && !live.error
      ? "Carregando os recados do Seu José…"
      : "Esta semana o Seu José mandou 7 recados. Disse 3 vezes que estava tonto, remarcou a consulta e avisou que o remédio da pressão está acabando.";

  return (
    <Stagger gap={0.08} className="pb-12">
      <StaggerItem>
        <header className="flex flex-col gap-5 px-5 pt-6 pb-6 md:flex-row md:items-end md:justify-between md:gap-12 md:px-16 md:pt-8">
          <div className="flex max-w-[820px] flex-col gap-[6px]">
            {live.enabled && !live.loaded && (
              <p role="status" className={`text-[13px] leading-4 font-medium ${live.error ? "text-pending" : "text-ink-muted"}`}>
                {live.error ? "Sem conexão com o servidor: mostrando dados de exemplo." : "Conectando ao servidor…"}
              </p>
            )}
            <h1 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-ink md:text-2xl md:leading-[38px] md:tracking-[-0.025em]">Agente da família</h1>
            <p className="text-[15px] leading-[24px] text-ink-muted md:text-base md:leading-[26px]">{sentence}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <WhatsAppButton text="Oi! Como está o Seu José hoje?" />
            <button
              type="button"
              onClick={() => openChat()}
              aria-haspopup="dialog"
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-md bg-ink px-[18px] py-[11px] text-sm leading-5 font-medium whitespace-nowrap text-white transition-colors duration-200 hover:bg-primary-strong"
            >
              <ChatIcon />
              {AGENT_WHATSAPP ? "Conversar aqui" : "Conversar com o agente"}
            </button>
          </div>
        </header>
      </StaggerItem>

      <div className="flex flex-col items-start gap-10 px-5 md:px-16 lg:flex-row lg:gap-14">
        <div className="flex w-full min-w-0 flex-col gap-10 lg:grow-[2] lg:basis-0">
          <StaggerItem>
            <NeedsSomeoneHome />
          </StaggerItem>
          <StaggerItem>
            <RecadosHome />
          </StaggerItem>
          <StaggerItem>
            <Insights onSeeRecados={() => navigate("/agente/recados?vista=semana")} />
          </StaggerItem>
        </div>
        <div className="flex w-full min-w-0 flex-col gap-8 lg:sticky lg:top-6 lg:grow lg:basis-0">
          <StaggerItem>
            <WhatsAppCard onChat={() => openChat()} />
          </StaggerItem>
          <StaggerItem>
            <ConversationsCard onOpen={openChat} />
          </StaggerItem>
          <StaggerItem>
            <WhoDoesWhat />
          </StaggerItem>
        </div>
      </div>
    </Stagger>
  );
}
