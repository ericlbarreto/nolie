import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import { Stagger, StaggerItem } from "../components/motion";
import { Insights } from "../features/agente/insights";
import { ConversationsCard, WhoDoesWhat } from "../features/agente/lateral";
import { NeedsSomeoneHome, RecadosHome, SummaryStrip } from "../features/agente/home-cards";
import { useAgenteUi } from "../features/agente/provider";
import { recadoWeight } from "../features/agente/priority";
import { taskStatus, useAgente } from "../features/agente/state";
import { ChatIcon } from "../features/agente/ui";

/**
 * Agente home. Read top to bottom: the day in one sentence and four numbers, then what needs a person (3 cards),
 * then today's recados (3 rows), then the week. The full lists and every item's page are one click away.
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
    <Stagger gap={0.08}>
      <StaggerItem>
        <header className="flex flex-col gap-6 px-5 pt-7 pb-5 md:flex-row md:items-end md:justify-between md:gap-12 md:px-16 md:pt-[36px] md:pb-6">
          <div className="flex max-w-[820px] flex-col gap-[10px]">
            {live.enabled && (
              <p role="status" className={`text-xs leading-4 font-medium ${live.error && !live.loaded ? "text-pending" : "text-resolved"}`}>
                {live.loaded ? "● Dados reais do servidor, ao vivo" : live.error ? "● Sem conexão com o servidor: mostrando dados de exemplo" : "● Conectando ao servidor…"}
              </p>
            )}
            <h1 className="text-2xl leading-[38px] font-semibold tracking-[-0.025em] text-ink">Agente da família</h1>
            <p className="text-base leading-[26px] text-ink-muted">{sentence}</p>
          </div>
          <button
            type="button"
            onClick={() => openChat()}
            aria-haspopup="dialog"
            className="flex shrink-0 cursor-pointer items-center justify-center gap-[10px] rounded-[10px] bg-ink px-[22px] py-[14px] text-[16px] leading-5 font-medium whitespace-nowrap text-white transition-colors duration-200 hover:bg-primary-strong"
          >
            <ChatIcon />
            Conversar com o agente
          </button>
        </header>
      </StaggerItem>

      <StaggerItem>
        <div className="px-5 pb-6 md:px-16">
          <SummaryStrip />
        </div>
      </StaggerItem>

      <div className="flex flex-col items-start gap-7 px-5 pb-12 md:px-16 lg:flex-row lg:gap-12">
        <div className="flex w-full min-w-0 flex-col gap-7 lg:grow-[2] lg:basis-0">
          <StaggerItem>
            <NeedsSomeoneHome />
          </StaggerItem>
          <StaggerItem>
            <RecadosHome />
          </StaggerItem>
          <StaggerItem>
            <Insights onSeeRecados={() => navigate("/agente/recados")} />
          </StaggerItem>
        </div>
        <div className="flex w-full min-w-0 flex-col gap-[20px] lg:grow lg:basis-0">
          <StaggerItem>
            <WhoDoesWhat />
          </StaggerItem>
          <StaggerItem>
            <ConversationsCard onOpen={openChat} />
          </StaggerItem>
        </div>
      </div>
    </Stagger>
  );
}
