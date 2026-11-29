import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { ConversationModal } from "./conversation-modal";
import { AGENT_DELAY_MS, cannedReply } from "./data";
import { conversationsKey, createConversation, getConversation, isServerConversation, sendMessage, toConversation, useConversations } from "./chat-live";
import { failureMessage, Notice } from "./notice";
import { useQueryClient } from "@tanstack/react-query";
import { liveEnabled, restoreAction, useLiveData, useLiveDispatch, type LiveData } from "./live";
import { AgenteContext, agenteReducer, initialAgenteState, type AgenteState } from "./state";
import { getBoot } from "../../lib/session";
import { demoFallbackAllowed } from "../onboarding/gate";

/**
 * The state of the Agente screens (tasks, messages, chats) lives above the pages, so the home, the lists and the
 * detail pages show the same data and moving between them does not lose a chat or a task change.
 */
interface Ui {
  openChat: (id?: string) => void;
  /** Shows the toast (used when a write fails). */
  notify: (message: string) => void;
  /** `enabled`: the app is wired to the server. `loaded`: the server's data arrived. `error`: it could not be reached. */
  live: { enabled: boolean; loaded: boolean; error: boolean };
}

const UiContext = createContext<Ui | null>(null);

/** First state with the API on: no tasks or messages until the server answers. The chats come from the saved conversations. */
const emptyLive: AgenteState = { ...initialAgenteState, conversations: [], tasks: [], recados: [], weekGroups: [], weekDays: initialAgenteState.weekDays.map((d) => ({ ...d, count: 0 })) };

export function useAgenteUi() {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error("useAgenteUi must be used inside AgenteProvider");
  return ctx;
}

export function AgenteProvider({ children }: { children: ReactNode }) {
  // With the API on, start empty: showing the demo tasks while the server answers would show made-up numbers.
  const [state, rawDispatch] = useReducer(agenteReducer, liveEnabled ? emptyLive : initialAgenteState);
  const [notice, setNotice] = useState<string | null>(null);
  const closeNotice = useCallback(() => setNotice(null), []);
  const lastServer = useRef<LiveData | undefined>(undefined);
  // A failed action: tell the person and put the screen back on the last server state (the refetch may not change
  // `live.data`, so the effect below would not do it).
  const onActionError = useCallback((message: string) => {
    setNotice(message);
    const back = restoreAction(lastServer.current);
    if (back) rawDispatch(back);
  }, []);
  const dispatch = useLiveDispatch(rawDispatch, onActionError);
  const live = useLiveData();
  lastServer.current = live.data;
  // The server's messages and tasks; if it cannot be reached (and nothing came yet), the demo ones, labelled as
  // such. Never in evaluator mode: they would pass as the evaluator's Seu José.
  useEffect(() => {
    if (live.data) rawDispatch({ type: "loadLive", ...live.data });
    else if (live.error && demoFallbackAllowed(getBoot())) rawDispatch({ type: "loadLive", tasks: initialAgenteState.tasks, recados: initialAgenteState.recados, weekDays: initialAgenteState.weekDays, weekGroups: initialAgenteState.weekGroups });
  }, [live.data, live.error]);

  const qc = useQueryClient();
  const chats = useConversations();
  // The saved conversations (summaries). The messages of one are fetched when it is opened or answered.
  useEffect(() => {
    if (chats.data) rawDispatch({ type: "syncChats", list: chats.data.map((c) => toConversation(c, new Date())) });
  }, [chats.data]);
  useEffect(() => {
    const id = state.openConversation;
    if (!liveEnabled || !id || !isServerConversation(id)) return;
    let cancelled = false;
    getConversation(id).then((c) => { if (!cancelled) rawDispatch({ type: "saveChat", conversation: toConversation(c, new Date()) }); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [state.openConversation]);

  const [chatOpen, setChatOpen] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const openChat = useCallback((id?: string) => {
    dispatch({ type: "openChat", id });
    setChatOpen(true);
  }, [dispatch]);

  /** Resolves false when the message was not saved (live mode), so the box can keep the typed text. */
  const send = useCallback(async (conversationId: string | null, text: string): Promise<boolean> => {
    let id = conversationId;
    if (!id) {
      id = `c-${Date.now()}`;
      dispatch({ type: "newChat", id });
    }
    const convId = id;
    const stamp = Date.now();
    if (liveEnabled) {
      const messageId = `u-${stamp}`;
      dispatch({ type: "send", conversationId: convId, message: { id: messageId, from: "user", text } });
      dispatch({ type: "typing", conversationId: convId, on: true });
      let savedId = convId;
      try {
        const saved = isServerConversation(convId) ? await sendMessage(convId, text) : await createConversation(text);
        savedId = saved.id;
        dispatch({ type: "saveChat", conversation: toConversation(saved, new Date()), replaces: convId });
        return true;
      } catch (e) {
        dispatch({ type: "unsend", conversationId: convId, messageId });
        setNotice(failureMessage(e));
        return false;
      } finally {
        // `saveChat` moves the indicator to the saved id, so clear both.
        dispatch({ type: "typing", conversationId: convId, on: false });
        if (savedId !== convId) dispatch({ type: "typing", conversationId: savedId, on: false });
        void qc.invalidateQueries({ queryKey: conversationsKey });
      }
    }
    dispatch({ type: "send", conversationId: convId, message: { id: `u-${stamp}`, from: "user", text } });
    dispatch({ type: "typing", conversationId: convId, on: true });
    const t = window.setTimeout(() => {
      const reply = cannedReply(text);
      dispatch({ type: "send", conversationId: convId, message: { id: `a-${stamp}`, from: "agent", paragraphs: reply.paragraphs, actions: reply.actions } });
      dispatch({ type: "typing", conversationId: convId, on: false });
    }, AGENT_DELAY_MS);
    timers.current.push(t);
    return true;
  }, [dispatch, qc]);

  const ui: Ui = { openChat, notify: setNotice, live: { enabled: liveEnabled, loaded: !!live.data, error: live.error } };

  return (
    <AgenteContext.Provider value={{ state, dispatch }}>
      <UiContext.Provider value={ui}>
        <MotionConfig reducedMotion="user">
          {children}
          <Notice message={notice} onClose={closeNotice} />
          <ConversationModal open={chatOpen} onClose={() => setChatOpen(false)} onSend={send} />
        </MotionConfig>
      </UiContext.Provider>
    </AgenteContext.Provider>
  );
}
