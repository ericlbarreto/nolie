import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { MotionConfig } from "motion/react";
import { Stagger, StaggerItem } from "../components/motion";
import { AGENT_DELAY_MS, cannedReply } from "../features/agente/data";
import { AgenteContext, agenteReducer, initialAgenteState } from "../features/agente/state";
import { NeedsSomeone } from "../features/agente/tasks";
import { Recados, type RecadosView } from "../features/agente/recados";
import { Insights } from "../features/agente/insights";
import { ConversationsCard, WhoDoesWhat } from "../features/agente/lateral";
import { ConversationModal } from "../features/agente/conversation-modal";
import { ChatIcon } from "../features/agente/ui";

export default function Agente() {
  const [state, dispatch] = useReducer(agenteReducer, initialAgenteState);
  const [chatOpen, setChatOpen] = useState(false);
  const [view, setView] = useState<RecadosView>("hoje");
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const openChat = useCallback((id?: string) => {
    dispatch({ type: "openChat", id });
    setChatOpen(true);
  }, []);

  const send = useCallback((conversationId: string | null, text: string) => {
    let id = conversationId;
    if (!id) {
      id = `c-${Date.now()}`;
      dispatch({ type: "newChat", id });
    }
    const convId = id;
    const stamp = Date.now();
    dispatch({ type: "send", conversationId: convId, message: { id: `u-${stamp}`, from: "user", text } });
    dispatch({ type: "typing", conversationId: convId, on: true });
    const t = window.setTimeout(() => {
      const reply = cannedReply(text);
      dispatch({
        type: "send",
        conversationId: convId,
        message: { id: `a-${stamp}`, from: "agent", paragraphs: reply.paragraphs, actions: reply.actions },
      });
      dispatch({ type: "typing", conversationId: convId, on: false });
    }, AGENT_DELAY_MS);
    timers.current.push(t);
  }, []);

  function seeRecados() {
    setView("semana");
    document.getElementById("recados")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <AgenteContext.Provider value={{ state, dispatch }}>
      <MotionConfig reducedMotion="user">
        <Stagger gap={0.08}>
          <StaggerItem>
            <header className="flex flex-col gap-6 px-5 pt-7 pb-6 md:flex-row md:items-end md:justify-between md:gap-12 md:px-16 md:pt-[36px] md:pb-8">
              <div className="flex max-w-[820px] flex-col gap-[10px]">
                <h1 className="text-2xl leading-[38px] font-semibold tracking-[-0.025em] text-ink">Agente da família</h1>
                <p className="text-base leading-[26px] text-ink-muted">
                  Esta semana o Seu José mandou 7 recados. Disse 3 vezes que estava tonto, remarcou a consulta e avisou que
                  o remédio da pressão está acabando.
                </p>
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

          <div className="flex flex-col items-start gap-7 px-5 pb-12 md:px-16 lg:flex-row lg:gap-12">
            <div className="flex w-full min-w-0 flex-col gap-7 lg:grow-[2] lg:basis-0">
              <StaggerItem>
                <NeedsSomeone />
              </StaggerItem>
              <StaggerItem>
                <Recados view={view} onView={setView} />
              </StaggerItem>
              <StaggerItem>
                <Insights onSeeRecados={seeRecados} />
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

        <ConversationModal open={chatOpen} onClose={() => setChatOpen(false)} onSend={send} />
      </MotionConfig>
    </AgenteContext.Provider>
  );
}
