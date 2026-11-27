import type { ConversationMessage, ConversationRow, ContactRow, PeopleDirectory } from "../../../voice/store.js";
import { newId } from "../../../voice/store.js";
import type { FamilyAgent } from "../../agent.js";
import type { AgentStore } from "../../store.js";
import type { WhatsAppGateway } from "./gateway.js";
import type { InboundMessage } from "./inbound.js";
import { maskPhone, samePhone, toE164 } from "./phone.js";
import { renderForWhatsApp } from "./render.js";

export interface ConversationPort {
  /** The caregiver's conversation updated in the last 24 h, else a new one. */
  open(personId: string, caregiverId: string, now: Date): Promise<ConversationRow>;
  append(personId: string, conversationId: string, messages: ConversationMessage[], at: string, title?: string): Promise<void>;
}

export interface RouterOptions {
  agent: FamilyAgent;
  gateway: WhatsAppGateway;
  store: AgentStore;
  directory: PeopleDirectory;
  conversations: ConversationPort;
  /** The people this deployment serves (demo: one). */
  personIds: () => string[];
  transcribe?: (audio: Buffer, mime: string) => Promise<string>;
  webUrl?: string;
  now: () => Date;
  log?: (message: string) => void;
}

const UNKNOWN_REPLY = "Não reconheço este número. Peça a quem cuida de quem você acompanha para incluir você no Nolie.";
const APOLOGY = "Não consegui responder agora. Tente de novo em instantes.";
const UNSUPPORTED_REPLY = "Por enquanto eu só entendo texto e áudio.";
const UNKNOWN_WINDOW_MS = 3_600_000;
const TITLE_CHARS = 40;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function createChannelRouter(o: RouterOptions): { handle(messages: InboundMessage[]): Promise<void> } {
  const log = o.log ?? (() => {});

  async function resolve(from: string): Promise<{ personId: string; caregiver: ContactRow } | undefined> {
    const phone = toE164(from);
    for (const personId of o.personIds()) {
      const caregiver = (await o.directory.caregivers(personId)).find((c) => samePhone(c.phone, phone));
      if (caregiver) return { personId, caregiver };
    }
    return undefined;
  }

  async function send(to: string, text: string): Promise<void> {
    const res = await o.gateway.sendText(to, text);
    if (!res.ok) log(`whatsapp-router: send failed (${maskPhone(to)})`);
  }

  async function one(m: InboundMessage, who: { personId: string; caregiver: ContactRow }): Promise<void> {
    // The number on file (with the ninth digit), not the spelling WhatsApp delivered.
    const to = toE164(who.caregiver.phone);
    let text: string | undefined;
    let prefix = "";
    if (m.kind === "text" || m.kind === "button") text = m.text;
    else if (m.kind === "audio") {
      if (!o.transcribe || !m.mediaId) return void (await send(to, APOLOGY));
      const media = await o.gateway.downloadMedia(m.mediaId);
      if (!media.ok) {
        log(`whatsapp-router: media download failed (${maskPhone(to)})`);
        return void (await send(to, APOLOGY));
      }
      text = (await o.transcribe(media.data, m.mime ?? media.mime)).trim();
      if (text) prefix = `Entendi: “${text}”\n\n`;
    }
    if (!text) return void (await send(to, UNSUPPORTED_REPLY));

    const now = o.now();
    const conversation = await o.conversations.open(who.personId, who.caregiver.id, now);
    const reply = await o.agent.reply({ personId: who.personId, text, history: conversation.messages, caregiverId: who.caregiver.id });
    const title = conversation.messages.some((x) => x.from === "user") ? undefined : clip(text, TITLE_CHARS);
    const at = now.toISOString();
    await o.conversations.append(who.personId, conversation.id, [
      { id: newId("msg"), from: "user", at, text },
      { id: newId("msg"), from: "agent", at: o.now().toISOString(), paragraphs: reply.paragraphs, ...(reply.blocks.length ? { blocks: reply.blocks } : {}) },
    ], at, title);
    await send(to, prefix + renderForWhatsApp(reply, o.webUrl));
  }

  async function handleOne(m: InboundMessage): Promise<void> {
    let who: { personId: string; caregiver: ContactRow } | undefined;
    try {
      if (!(await o.store.claimInbound(m.id, o.now()))) return;
      who = await resolve(m.from);
      if (!who) {
        if (await o.store.claimUnknownReply(m.from, o.now(), UNKNOWN_WINDOW_MS)) await send(toE164(m.from), UNKNOWN_REPLY);
        return;
      }
      if (who.caregiver.consents_whatsapp === false) {
        log(`whatsapp-router: no WhatsApp consent (${maskPhone(toE164(m.from))})`);
        return;
      }
      await o.store.touchWindow(who.caregiver.id, o.now());
      await one(m, who);
    } catch (e) {
      try {
        log(`whatsapp-router: ${e instanceof Error ? e.name : "error"} (${maskPhone(toE164(m.from))})`);
        if (who && who.caregiver.consents_whatsapp !== false) await o.gateway.sendText(toE164(who.caregiver.phone), APOLOGY).catch(() => {});
      } catch { /* the router never throws */ }
    }
  }

  return {
    async handle(messages) {
      for (const m of messages) await handleOne(m);
    },
  };
}
