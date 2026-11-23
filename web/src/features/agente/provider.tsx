import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { ConversationModal } from "./conversation-modal";
import { AGENT_DELAY_MS, cannedReply } from "./data";
import { liveEnabled, useLiveData, useLiveDispatch } from "./live";
import { AgenteContext, agenteReducer, initialAgenteState } from "./state";

/**
 * The state of the Agente screens (tasks, messages, chats) lives above the pages, so the home, the lists and the
 * detail pages show the same data and moving between them does not lose a chat or a task change.
 */
interface Ui {
  openChat: (id?: string) => void;
  /** `enabled`: the app is wired to the server. `loaded`: the server's data arrived. `error`: it could not be reached. */
  live: { enabled: boolean; loaded: boolean; error: boolean };
}

const UiContext = createContext<Ui | null>(null);

export function useAgenteUi() {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error("useAgenteUi must be used inside AgenteProvider");
  return ctx;
}

export function AgenteProvider({ children }: { children: ReactNode }) {
  const [state, rawDispatch] = useReducer(agenteReducer, initialAgenteState);
  const dispatch = useLiveDispatch(rawDispatch);
  const live = useLiveData();
  // With the API on, the screens show the server's messages and tasks (and keep the demo ones if it cannot reach it).
  useEffect(() => { if (live.data) rawDispatch({ type: "loadLive", ...live.data }); }, [live.data]);

  const [chatOpen, setChatOpen] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const openChat = useCallback((id?: string) => {
    dispatch({ type: "openChat", id });
    setChatOpen(true);
  }, [dispatch]);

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
      dispatch({ type: "send", conversationId: convId, message: { id: `a-${stamp}`, from: "agent", paragraphs: reply.paragraphs, actions: reply.actions } });
      dispatch({ type: "typing", conversationId: convId, on: false });
    }, AGENT_DELAY_MS);
    timers.current.push(t);
  }, [dispatch]);

  const ui: Ui = { openChat, live: { enabled: liveEnabled, loaded: !!live.data, error: live.error } };

  return (
    <AgenteContext.Provider value={{ state, dispatch }}>
      <UiContext.Provider value={ui}>
        <MotionConfig reducedMotion="user">
          {children}
          <ConversationModal open={chatOpen} onClose={() => setChatOpen(false)} onSend={send} />
        </MotionConfig>
      </UiContext.Provider>
    </AgenteContext.Provider>
  );
}
