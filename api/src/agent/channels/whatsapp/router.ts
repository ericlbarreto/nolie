import type { ConversationMessage, ConversationRow, ContactRow, PeopleDirectory } from "../../../voice/store.js";
import { newId } from "../../../voice/store.js";
import type { FamilyAgent } from "../../agent.js";
import { parseChoice } from "../../clarify/choice.js";
import type { ClarifyPort } from "../../clarify/port.js";
import { FEED_TITLE } from "../../proactive/feed.js";
import type { executeProposal } from "../../proposals.js";
import type { AgentStore } from "../../store.js";
import type { WhatsAppGateway } from "./gateway.js";
import type { InboundMessage } from "./inbound.js";
import { maskPhone, samePhone, toE164 } from "./phone.js";
import { renderForWhatsApp } from "./render.js";
import { parseNolieMessage } from "../../../onboarding/codes.js";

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
  /** The people this deployment serves (mode "0": the fixed Seu José). Unused when `ownerOf` is given. */
  personIds: () => Promise<string[]>;
  /**
   * Evaluator mode: the sender is only ever the verified owner of an active demo person (this lookup). A number that
   * is only someone's "outra pessoa", or any other member's, is an unknown number here.
   */
  ownerOf?: (phone: string) => Promise<string | undefined>;
  /** Evaluator mode: a message from a resolved owner counts as use of that demo person (the idle expiry reads it). */
  markUsed?: (personId: string) => Promise<void>;
  /**
   * Answers to the message being handled for a number that is not resolved to a caregiver (the "NOLIE <code>"
   * answers, the unknown-number hint). Evaluator mode passes the ungated gateway: such a number just wrote to Nolie,
   * but it is not a verified owner, so `gateway` would refuse it. Default: `gateway`.
   */
  replyGateway?: Pick<WhatsAppGateway, "sendText">;
  /** What an unknown number hears (at most once an hour). Default: ask the family to add them. */
  unknownReply?: string;
  transcribe?: (audio: Buffer, mime: string) => Promise<string>;
  /** Answers to the medicine question; without it the router never treats a text as an answer. */
  clarify?: ClarifyPort;
  /** Confirms or cancels the caregiver's open proposal. */
  proposals?: { execute(id: string, caregiverId: string, decision: "confirm" | "cancel"): ReturnType<typeof executeProposal> };
  /** Keeps what was said in a consultation (the text only). */
  consultations?: { save(c: { personId: string; caregiverId: string; transcript: string; at: Date }): Promise<unknown> };
  /**
   * Evaluator mode: a "NOLIE <6 digits>" message confirms a signup. Handled before anything else; returns the
   * reply (undefined = stay silent). Leave out (mode "0") and such a message is an ordinary one.
   */
  onboarding?: { confirm(waId: string, code: string): Promise<string | undefined> };
  webUrl?: string;
  now: () => Date;
  log?: (message: string) => void;
}

const UNKNOWN_REPLY = "Não reconheço este número. Peça a quem cuida de quem você acompanha para incluir você no Nolie.";
/** Evaluator mode: an unknown number hears how to sign up, nothing else. */
export const SIGNUP_HINT = "Não reconheço este número. Para testar a Nolie, faça o cadastro no site e mande daqui a mensagem com o código que aparece na tela.";
const APOLOGY = "Não consegui responder agora. Tente de novo em instantes.";
const UNSUPPORTED_REPLY = "Por enquanto eu só entendo texto e áudio.";
const CONFIRM = /^\s*(sim|s|confirmo|ok)\s*[.!]?\s*$/i;
const CANCEL = /^\s*(n[aã]o|cancela|cancelar)\s*[.!]?\s*$/i;
const DONT_KNOW = /^\s*n[aã]o sei\s*[.!]?\s*$/i;
/** Consultation mode needs an explicit marker: the bare word, or "consulta:" / "consulta -". "Consulta de amanhã é que horas?" is a question. */
const CONSULTATION = /^\s*consulta\s*$|^\s*consulta\s*[:\-–—]/i;
const CONSULTATION_MODE = "consultation";
const CONSULTATION_MS = 30 * 60_000;
const CONSENT_REPLY = "Pode mandar o áudio da consulta. Antes: você tem o consentimento do idoso e do médico para gravar? Se sim, mande o áudio agora. Eu guardo só o texto do que foi dito, nunca o áudio.";
const NAME_QUESTION = "Qual é o nome do remédio?";
const ALREADY_RESOLVED = "Esse recado já foi resolvido por outra pessoa.";
const NO_SPEECH = "Não consegui entender o áudio. Pode mandar de novo?";
const UNKNOWN_WINDOW_MS = 3_600_000;
const TITLE_CHARS = 40;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function createChannelRouter(o: RouterOptions): { handle(messages: InboundMessage[]): Promise<void> } {
  const log = o.log ?? (() => {});

  async function resolve(from: string): Promise<{ personId: string; caregiver: ContactRow } | undefined> {
    const phone = toE164(from);
    const owned = o.ownerOf ? await o.ownerOf(phone) : undefined;
    const personIds = o.ownerOf ? (owned ? [owned] : []) : await o.personIds();
    for (const personId of personIds) {
      const caregiver = (await o.directory.caregivers(personId)).find((c) => samePhone(c.phone, phone));
      if (caregiver) return { personId, caregiver };
    }
    return undefined;
  }

  async function send(to: string, text: string, gateway: Pick<WhatsAppGateway, "sendText"> = o.gateway): Promise<void> {
    const res = await gateway.sendText(to, text);
    if (!res.ok) log(`whatsapp-router: send failed (${maskPhone(to)})`);
  }
  /** An answer to the message just handled, for a number that is no caregiver (yet). */
  const reply = (to: string, text: string) => send(to, text, o.replyGateway ?? o.gateway);

  /** Steps 1 to 3 of the order of handling. True when the text was an answer and needs no agent. */
  async function answered(text: string, to: string, who: { personId: string; caregiver: ContactRow }): Promise<boolean> {
    const now = o.now();
    const cg = who.caregiver.id;
    const clar = o.clarify ? await o.store.openClarificationFor(cg, now) : undefined;
    // While a name is awaited, a confirm or cancel word or "não sei" is never a medicine name: it goes on to the next handler.
    const notAName = !!clar?.awaitingName && (CONFIRM.test(text) || CANCEL.test(text) || DONT_KNOW.test(text));
    if (o.clarify && clar && !notAName) {
      const choice = parseChoice(text, clar.options, clar.awaitingName);
      if (choice.kind === "other") {
        await o.store.updateClarification(clar.eventId, cg, { awaitingName: true });
        await send(to, NAME_QUESTION);
        return true;
      }
      if (choice.kind === "option" || choice.kind === "typed") {
        const result = await o.clarify.resolve(clar.eventId, choice.kind === "option" ? { medication_id: choice.option.id } : { medication_name: choice.name });
        if (result === "invalid") {
          await o.store.updateClarification(clar.eventId, cg, { awaitingName: true });
          await send(to, NAME_QUESTION);
          return true;
        }
        await o.store.updateClarification(clar.eventId, cg, { status: "answered" });
        const label = choice.kind === "option" ? `${choice.option.name}${choice.option.dose ? ` ${choice.option.dose}` : ""}` : choice.name;
        await send(to, result === "ok" ? `Anotei: ${label}. Vou seguir com o pedido.` : ALREADY_RESOLVED);
        return true;
      }
    }
    if (o.proposals && (CONFIRM.test(text) || CANCEL.test(text))) {
      const open = await o.store.openProposalFor(cg, now);
      // Only the proposal the caregiver was just shown in this conversation: a bare "sim" may answer something else.
      const conversation = open ? await o.conversations.open(who.personId, cg, now) : undefined;
      const last = conversation?.messages.filter((m) => m.from === "agent").pop();
      if (open && last?.blocks?.some((b) => b.type === "confirm" && b.proposal_id === open.id)) {
        const confirm = CONFIRM.test(text);
        const res = await o.proposals.execute(open.id, cg, confirm ? "confirm" : "cancel");
        await send(to, !res.ok ? "Não consegui fazer isso agora." : confirm ? `Feito: ${res.label}.` : "Tudo bem, cancelei.");
        return true;
      }
    }
    if (o.consultations && CONSULTATION.test(text)) {
      await o.store.setMode(cg, CONSULTATION_MODE, new Date(now.getTime() + CONSULTATION_MS));
      await send(to, CONSENT_REPLY);
      return true;
    }
    return false;
  }

  async function activeConsultation(caregiverId: string): Promise<boolean> {
    if (!o.consultations) return false;
    const mode = await o.store.getMode(caregiverId);
    return !!mode && mode.mode === CONSULTATION_MODE && mode.expiresAt.getTime() > o.now().getTime();
  }

  async function one(m: InboundMessage, who: { personId: string; caregiver: ContactRow }): Promise<void> {
    // The number on file (with the ninth digit), not the spelling WhatsApp delivered.
    const to = toE164(who.caregiver.phone);
    let text: string | undefined;
    let prefix = "";
    if (m.kind === "text" || m.kind === "button") {
      text = m.text;
      if (text && (await answered(text, to, who))) return;
    } else if (m.kind === "audio") {
      if (!o.transcribe || !m.mediaId) return void (await send(to, APOLOGY));
      const media = await o.gateway.downloadMedia(m.mediaId);
      if (!media.ok) {
        log(`whatsapp-router: media download failed (${maskPhone(to)})`);
        return void (await send(to, APOLOGY));
      }
      text = (await o.transcribe(media.data, m.mime ?? media.mime)).trim();
      const consulting = await activeConsultation(who.caregiver.id);
      if (text && consulting && o.consultations) {
        await o.consultations.save({ personId: who.personId, caregiverId: who.caregiver.id, transcript: text, at: o.now() });
        await o.store.clearMode(who.caregiver.id);
        await send(to, `Guardei o que foi dito na consulta (${text.split(/\s+/).length} palavras). Pergunte quando quiser, por exemplo: o que o médico disse?`);
        return;
      }
      if (!text && consulting) return void (await send(to, NO_SPEECH));
      if (text) prefix = `Entendi: “${text}”\n\n`;
    }
    if (!text) return void (await send(to, UNSUPPORTED_REPLY));

    const now = o.now();
    const conversation = await o.conversations.open(who.personId, who.caregiver.id, now);
    const reply = await o.agent.reply({ personId: who.personId, text, history: conversation.messages, caregiverId: who.caregiver.id });
    const title = conversation.title === FEED_TITLE || conversation.messages.some((x) => x.from === "user") ? undefined : clip(text, TITLE_CHARS);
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
      // Before the agent and before the "unknown number" answer: the sender has no signup yet.
      const code = o.onboarding && m.kind === "text" ? parseNolieMessage(m.text) : undefined;
      if (code) {
        const answer = await o.onboarding!.confirm(m.from, code);
        if (answer) await reply(toE164(m.from), answer);
        return;
      }
      who = await resolve(m.from);
      if (!who) {
        if (await o.store.claimUnknownReply(m.from, o.now(), UNKNOWN_WINDOW_MS)) await reply(toE164(m.from), o.unknownReply ?? UNKNOWN_REPLY);
        return;
      }
      await o.markUsed?.(who.personId);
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
