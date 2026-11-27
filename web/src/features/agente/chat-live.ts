import { useQuery } from "@tanstack/react-query";
import { apiDeleteCoded, apiGet, apiPostCoded, API_URL, CAREGIVER_ID, PERSON_ID } from "../../lib/api";
import type { AgentBlock, ChartBlock, ConfirmBlock, ChatMessage, Conversation, DayGroup } from "./data";

/**
 * The conversations with the family agent on real data (`/agent/conversations`). The server stores the question
 * and the agent's answer; this file maps them to the shapes the chat screens already use.
 */
export interface ApiChatMessage { id: string; from: "user" | "agent"; at: string; text?: string; paragraphs?: string[]; blocks?: unknown[] }
export interface ApiConversation {
  id: string; title: string; created_at: string; updated_at: string; caregiver_id: string; caregiver_name: string;
  /** Present on a single conversation; the list returns summaries (with `preview`) instead. */
  messages?: ApiChatMessage[];
}

const TZ = "America/Sao_Paulo";
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const hm = (d: Date) => {
  const p = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  return `${p.find((x) => x.type === "hour")!.value}h${p.find((x) => x.type === "minute")!.value}`;
};
/** Whole days between two São Paulo calendar days. */
const daysBetween = (a: Date, b: Date) => Math.round((Date.parse(dayKey(b)) - Date.parse(dayKey(a))) / 86_400_000);

const isChart = (b: unknown): b is ChartBlock =>
  typeof b === "object" && b !== null && (b as ChartBlock).type === "chart" && (b as ChartBlock).kind === "bars" && Array.isArray((b as ChartBlock).points);
const isConfirm = (b: unknown): b is ConfirmBlock =>
  typeof b === "object" && b !== null && (b as ConfirmBlock).type === "confirm" && typeof (b as ConfirmBlock).proposal_id === "string" && typeof (b as ConfirmBlock).label === "string";
const isBlock = (b: unknown): b is AgentBlock => isChart(b) || isConfirm(b);

export function toConversation(c: ApiConversation, now: Date): Conversation {
  const at = new Date(c.updated_at);
  const age = daysBetween(at, now);
  const day: DayGroup = age <= 0 ? "Hoje" : age === 1 ? "Ontem" : "Esta semana";
  const time = `${hm(at)} · ${c.caregiver_name}`;
  const messages: ChatMessage[] = (c.messages ?? []).map((m) =>
    m.from === "user"
      ? { id: m.id, from: "user", text: m.text ?? "" }
      : { id: m.id, from: "agent", paragraphs: m.paragraphs ?? (m.text ? [m.text] : []), ...(m.blocks?.some(isBlock) ? { blocks: m.blocks.filter(isBlock) } : {}) },
  );
  return { id: c.id, title: c.title, day, meta: time, sideMeta: `${day === "Esta semana" ? new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, weekday: "long" }).format(at).replace(/^./, (x) => x.toUpperCase()) : day}, ${time}`, messages };
}

/** The send box accepts a text only when there is one and no answer is pending in this conversation. */
export const canSend = (draft: string, typing: boolean) => !typing && draft.trim().length > 0;

/** Server ids start with `conv_`; a chat opened on the screen but not yet saved has a local `c-...` id. */
export const isServerConversation = (id: string) => id.startsWith("conv_");

const base = `/api/persons/${PERSON_ID}/agent/conversations`;
export const conversationsKey = ["voice", "conversations"] as const;

export const listConversations = () => apiGet<{ items: ApiConversation[] }>(base).then((r) => r.items);
export const getConversation = (id: string) => apiGet<ApiConversation>(`${base}/${encodeURIComponent(id)}`);
/** The saved conversations (summaries), newest first. Refreshes with the rest of the "voice" data. */
export function useConversations() {
  return useQuery({ queryKey: conversationsKey, enabled: API_URL !== undefined, refetchInterval: 30_000, queryFn: listConversations });
}

export const createConversation = (text?: string) => apiPostCoded<ApiConversation>(base, { caregiver_id: CAREGIVER_ID, ...(text ? { text } : {}) });
export const sendMessage = (id: string, text: string) => apiPostCoded<ApiConversation>(`${base}/${encodeURIComponent(id)}/messages`, { caregiver_id: CAREGIVER_ID, text });
export const deleteConversation = (id: string) => apiDeleteCoded<{ ok: true }>(`${base}/${encodeURIComponent(id)}`);
