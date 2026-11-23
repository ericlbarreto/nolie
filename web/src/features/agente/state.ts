import { createContext, useContext, type Dispatch } from "react";
import {
  initialConversations,
  initialTasks,
  recadosHoje,
  weekDays,
  weekGroups,
  type ChatMessage,
  type Conversation,
  type PersonId,
  type Recado,
  type Task,
  type WeekDay,
  type WeekGroup,
} from "./data";
import { personLabel, viewer } from "./people";

export interface AgenteState {
  tasks: Task[];
  /** Today's messages and the week. Demo fixtures until the server's data arrives (`loadLive`). */
  recados: Recado[];
  weekDays: WeekDay[];
  weekGroups: WeekGroup[];
  conversations: Conversation[];
  /** Conversation shown in the modal; null when the modal is closed. */
  openConversation: string | null;
  /** Ids of conversations waiting for an agent reply (typing indicator). */
  typing: string[];
  /** Insight "Levar para a consulta de quinta" already added. */
  addedToAppointment: boolean;
}

export const initialAgenteState: AgenteState = {
  tasks: initialTasks,
  recados: recadosHoje,
  weekDays,
  weekGroups,
  conversations: initialConversations,
  openConversation: null,
  typing: [],
  addedToAppointment: false,
};

export type AgenteAction =
  | { type: "take"; taskId: string }
  | { type: "assign"; taskId: string; person: PersonId }
  | { type: "askGroup"; taskId: string }
  | { type: "done"; taskId: string }
  | { type: "openChat"; id?: string }
  | { type: "closeChat" }
  | { type: "newChat"; id: string }
  | { type: "send"; conversationId: string; message: ChatMessage }
  | { type: "typing"; conversationId: string; on: boolean }
  | { type: "deleteChat"; id: string }
  /** Live chats: the saved list arrived. Keeps loaded messages and unsaved local chats. */
  | { type: "syncChats"; list: Conversation[] }
  /** Live chats: a saved conversation (with its messages) replaces the local one with id `replaces`, or is added. */
  | { type: "saveChat"; conversation: Conversation; replaces?: string }
  /** Live chats: the message was not saved; take it back out of the chat. */
  | { type: "unsend"; conversationId: string; messageId: string }
  | { type: "addToAppointment" }
  | { type: "loadLive"; tasks: Task[]; recados: Recado[]; weekDays: WeekDay[]; weekGroups: WeekGroup[] };

function updateTask(tasks: Task[], id: string, fn: (t: Task) => Task) {
  return tasks.map((t) => (t.id === id ? fn(t) : t));
}

export function agenteReducer(state: AgenteState, action: AgenteAction): AgenteState {
  switch (action.type) {
    case "take":
      return {
        ...state,
        tasks: updateTask(state.tasks, action.taskId, (t) =>
          t.done ? t : { ...t, owner: { kind: "person", person: viewer(), since: "agora" } },
        ),
      };
    case "assign":
      return {
        ...state,
        tasks: updateTask(state.tasks, action.taskId, (t) => ({
          ...t,
          owner: { kind: "person", person: action.person, since: "agora" },
        })),
      };
    case "askGroup":
      return { ...state, tasks: updateTask(state.tasks, action.taskId, (t) => ({ ...t, owner: { kind: "group" } })) };
    case "done":
      return {
        ...state,
        tasks: updateTask(state.tasks, action.taskId, (t) => ({
          ...t,
          done: { by: t.owner.kind === "person" ? t.owner.person : viewer(), when: "agora", quoteWhen: "hoje" },
        })),
      };
    case "openChat":
      return { ...state, openConversation: action.id ?? state.conversations[0]?.id ?? null };
    case "closeChat":
      return { ...state, openConversation: null };
    case "newChat": {
      const fresh: Conversation = {
        id: action.id,
        title: "Nova conversa",
        day: "Hoje",
        meta: `agora · ${personLabel(viewer()).name}`,
        sideMeta: `Hoje, agora · ${personLabel(viewer()).name}`,
        messages: [],
      };
      return { ...state, conversations: [fresh, ...state.conversations], openConversation: fresh.id };
    }
    case "send":
      return {
        ...state,
        conversations: state.conversations.map((c) => {
          if (c.id !== action.conversationId) return c;
          const isFirst = c.messages.length === 0 && action.message.from === "user";
          return {
            ...c,
            title: isFirst && action.message.from === "user" ? clip(action.message.text) : c.title,
            messages: [...c.messages, action.message],
          };
        }),
      };
    case "typing":
      return {
        ...state,
        typing: action.on
          ? [...state.typing.filter((id) => id !== action.conversationId), action.conversationId]
          : state.typing.filter((id) => id !== action.conversationId),
      };
    case "deleteChat": {
      const conversations = state.conversations.filter((c) => c.id !== action.id);
      const open =
        state.openConversation === action.id ? (conversations[0]?.id ?? null) : state.openConversation;
      return { ...state, conversations, openConversation: open, typing: state.typing.filter((id) => id !== action.id) };
    }
    case "syncChats": {
      const local = new Map(state.conversations.map((c) => [c.id, c]));
      const saved = action.list.map((c) => ({ ...c, messages: local.get(c.id)?.messages ?? c.messages }));
      const unsaved = state.conversations.filter((c) => c.id.startsWith("c-"));
      const conversations = [...unsaved, ...saved];
      const open = state.openConversation && conversations.some((c) => c.id === state.openConversation) ? state.openConversation : null;
      return { ...state, conversations, openConversation: open };
    }
    case "saveChat": {
      const from = action.replaces ?? action.conversation.id;
      const exists = state.conversations.some((c) => c.id === from);
      const conversations = exists ? state.conversations.map((c) => (c.id === from ? action.conversation : c)) : [action.conversation, ...state.conversations];
      return {
        ...state,
        conversations,
        openConversation: state.openConversation === from ? action.conversation.id : state.openConversation,
        typing: state.typing.map((id) => (id === from ? action.conversation.id : id)),
      };
    }
    case "unsend":
      return { ...state, conversations: state.conversations.map((c) => (c.id === action.conversationId ? { ...c, messages: c.messages.filter((m) => m.id !== action.messageId) } : c)) };
    case "addToAppointment":
      return { ...state, addedToAppointment: true };
    case "loadLive":
      return { ...state, tasks: action.tasks, recados: action.recados, weekDays: action.weekDays, weekGroups: action.weekGroups };
  }
}

function clip(text: string) {
  const t = text.trim();
  return t.length > 40 ? `${t.slice(0, 38).trimEnd()}…` : t;
}

/* ---------------------------------------------------------------- Selectors */

export type TaskStatus = "open" | "owned" | "group" | "done";

export function taskStatus(t: Task): TaskStatus {
  if (t.done) return "done";
  if (t.owner.kind === "person") return "owned";
  if (t.owner.kind === "group") return "group";
  return "open";
}

export function personById(id: PersonId) {
  return personLabel(id);
}

export function summaryCounts(tasks: Task[]) {
  let open = 0;
  let progress = 0;
  let done = 0;
  for (const t of tasks) {
    const s = taskStatus(t);
    if (s === "done") done++;
    else if (s === "owned") progress++;
    else open++;
  }
  const parts = [`${open} sem responsável`, `${progress} em andamento`, `${done} ${done === 1 ? "feito" : "feitos"}`];
  return parts.join(" · ");
}

/** What each person has open and done, for "Quem cuida do quê" and the menu. */
export function workload(tasks: Task[], id: PersonId) {
  const open = tasks.filter((t) => !t.done && t.owner.kind === "person" && t.owner.person === id);
  const done = tasks.filter((t) => t.done?.by === id);
  return { open, done };
}

export function workloadLine(tasks: Task[], id: PersonId) {
  const { open, done } = workload(tasks, id);
  const head = open.length ? open.map((t) => t.short).join(", ") : "Nada em aberto";
  return done.length ? `${head} · ${done.length} ${done.length === 1 ? "feito" : "feitos"}` : head;
}

/* ------------------------------------------------------------------ Context */

export const AgenteContext = createContext<{ state: AgenteState; dispatch: Dispatch<AgenteAction> } | null>(null);

export function useAgente() {
  const ctx = useContext(AgenteContext);
  if (!ctx) throw new Error("useAgente must be used inside AgenteContext");
  return ctx;
}
