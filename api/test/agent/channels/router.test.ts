import { describe, expect, it, vi } from "vitest";
import { createChannelRouter, SIGNUP_HINT, type ConversationPort } from "../../../src/agent/channels/whatsapp/router.js";
import type { FamilyAgent, Reply, Turn } from "../../../src/agent/agent.js";
import type { AgentStore } from "../../../src/agent/store.js";
import { createMemoryAgentStore } from "../memory-store.js";
import type { InboundMessage } from "../../../src/agent/channels/whatsapp/inbound.js";
import type { MediaResult, SendResult, WhatsAppGateway } from "../../../src/agent/channels/whatsapp/gateway.js";
import type { ContactRow, ConversationMessage, ConversationRow, PeopleDirectory } from "../../../src/voice/store.js";

const MARIA = "+5589988161225";
const T0 = new Date("2026-11-27T12:00:00.000Z");
const HOUR = 3_600_000;
const APOLOGY = "Não consegui responder agora. Tente de novo em instantes.";

const contact = (id: string, name: string, phone: string, over: Partial<ContactRow> = {}): ContactRow =>
  ({ id, elder_id: "p1", name, phone, role: "filha", is_checker: true, checker_order: 1, ...over });

function setup(o: { caregivers?: ContactRow[]; agent?: (t: Turn) => Promise<Reply>; transcribe?: (a: Buffer, m: string) => Promise<string>; noTranscribe?: boolean; download?: MediaResult; send?: () => Promise<SendResult>; ownerOf?: (phone: string) => Promise<string | undefined> } = {}) {
  let clock = T0;
  const turns: Turn[] = [];
  const agent: FamilyAgent = {
    async reply(t) {
      turns.push({ ...t, history: [...t.history] });
      return o.agent ? o.agent(t) : { paragraphs: ["Resposta."], blocks: [], source: "agent" };
    },
  };
  const sent: { to: string; text: string }[] = [];
  const downloads: string[] = [];
  const gateway: WhatsAppGateway = {
    async sendText(to, text) { sent.push({ to, text }); return o.send ? o.send() : { ok: true, id: "w" }; },
    async sendTemplate() { return { ok: true, id: "t" }; },
    async downloadMedia(id) { downloads.push(id); return o.download ?? { ok: true, data: Buffer.from("a"), mime: "audio/ogg" }; },
    sent: () => sent.length,
  };
  const seen = new Set<string>();
  const unknownAt = new Map<string, number>();
  const store: AgentStore = {
    ...createMemoryAgentStore(),
    async claimInbound(id) { if (seen.has(id)) return false; seen.add(id); return true; },
    async claimUnknownReply(waId, now, windowMs) {
      const last = unknownAt.get(waId);
      if (last !== undefined && now.getTime() - last < windowMs) return false;
      unknownAt.set(waId, now.getTime());
      return true;
    },
  };
  const caregivers = o.caregivers ?? [contact("c1", "Maria", MARIA), contact("c2", "Pedro", "+5511911112222", { checker_order: 2 })];
  const directory: PeopleDirectory = {
    async person() { return { id: "p1", name: "Seu José" }; },
    async caregivers() { return caregivers; },
    async profile() { return undefined; },
    async updateProfile() { return false; },
  };
  const conversationsList: ConversationRow[] = [];
  const conversations: ConversationPort = {
    async open(personId, caregiverId, now) {
      const found = conversationsList.find((c) => c.elder_id === personId && c.caregiver_id === caregiverId && now.getTime() - Date.parse(c.updated_at) < 24 * HOUR);
      if (found) return structuredClone(found);
      const c: ConversationRow = { id: `conv${conversationsList.length + 1}`, elder_id: personId, caregiver_id: caregiverId, title: "Nova conversa", created_at: now.toISOString(), updated_at: now.toISOString(), messages: [] };
      conversationsList.push(c);
      return structuredClone(c);
    },
    async append(_personId, id, messages: ConversationMessage[], at, title) {
      const c = conversationsList.find((x) => x.id === id)!;
      c.messages.push(...messages);
      c.updated_at = at;
      if (title) c.title = title;
    },
  };
  const log = vi.fn();
  const transcribe = o.noTranscribe ? undefined : (o.transcribe ?? (async () => "tomei o remédio"));
  const replies: { to: string; text: string }[] = [];
  const evaluator = o.ownerOf
    ? { ownerOf: o.ownerOf, unknownReply: SIGNUP_HINT, replyGateway: { async sendText(to: string, t: string) { replies.push({ to, text: t }); return { ok: true as const, id: "r" }; } } }
    : {};
  const personIds = vi.fn(async () => ["p1"]);
  const router = createChannelRouter({ agent, gateway, store, directory, conversations, personIds, transcribe, webUrl: "https://nolie.example", now: () => clock, log, ...evaluator });
  return { router, turns, sent, replies, personIds, downloads, conversationsList, log, setNow: (d: Date) => { clock = d; } };
}

const text = (id: string, body: string, from = "558988161225"): InboundMessage => ({ id, from, at: T0.toISOString(), kind: "text", text: body });

describe("channel router in evaluator mode (ownerOf)", () => {
  const ownerIsMaria = async (phone: string) => (phone.replace(/\D/g, "").endsWith("88161225") ? "p1" : undefined);

  it("a verified owner reaches the agent of their own Seu José", async () => {
    const s = setup({ ownerOf: ownerIsMaria });
    await s.router.handle([text("m1", "oi")]);
    expect(s.turns.map((t) => [t.personId, t.caregiverId])).toEqual([["p1", "c1"]]);
    expect(s.sent).toEqual([{ to: MARIA, text: "Resposta." }]);
    expect(s.personIds).not.toHaveBeenCalled();
  });

  it("a member who is not the verified owner is an unknown number: the signup hint, through the reply gateway, and no agent", async () => {
    const s = setup({ ownerOf: ownerIsMaria });
    await s.router.handle([text("m1", "oi", "5511911112222")]);
    expect(s.turns).toEqual([]);
    expect(s.sent).toEqual([]);
    expect(s.replies).toEqual([{ to: "+5511911112222", text: SIGNUP_HINT }]);
    // At most once an hour.
    await s.router.handle([text("m2", "oi de novo", "5511911112222")]);
    expect(s.replies).toHaveLength(1);
  });
});

describe("channel router", () => {
  it("answers a caregiver whose number lacks the ninth digit and records the conversation", async () => {
    const s = setup();
    const body = "Como o Seu José passou a noite? Quero saber tudo sobre o sono e a pressão dele";
    await s.router.handle([text("m1", body)]);
    expect(s.turns).toEqual([{ personId: "p1", text: body, history: [], caregiverId: "c1" }]);
    expect(s.sent).toEqual([{ to: MARIA, text: "Resposta." }]);
    const c = s.conversationsList[0]!;
    expect(c.caregiver_id).toBe("c1");
    expect(c.messages.map((m) => m.from)).toEqual(["user", "agent"]);
    expect(c.messages[0]!.text).toBe(body);
    expect(c.messages[1]!.paragraphs).toEqual(["Resposta."]);
    expect(c.title).toBe(`${body.slice(0, 39)}…`);
    expect(c.title.length).toBe(40);
  });

  it("never retitles the 'Novidades do agente' feed when a reply continues it", async () => {
    const s = setup();
    const at = T0.toISOString();
    s.conversationsList.push({ id: "feed", elder_id: "p1", caregiver_id: "c1", title: "Novidades do agente", created_at: at, updated_at: at, messages: [{ id: "n1", from: "agent", at, paragraphs: ["Ele falou da barriga 3 vezes."] }] });
    await s.router.handle([text("m1", "Quantas vezes ele falou da barriga?")]);
    expect(s.conversationsList).toHaveLength(1);
    expect(s.conversationsList[0]!.title).toBe("Novidades do agente");
    expect(s.conversationsList[0]!.messages).toHaveLength(3);
  });

  it("continues the conversation within 24 h and opens a new one after 25 h", async () => {
    const s = setup();
    await s.router.handle([text("m1", "primeira")]);
    s.setNow(new Date(T0.getTime() + HOUR));
    await s.router.handle([text("m2", "segunda")]);
    expect(s.turns[1]!.history.map((m) => m.text ?? m.paragraphs?.[0])).toEqual(["primeira", "Resposta."]);
    expect(s.conversationsList).toHaveLength(1);
    s.setNow(new Date(T0.getTime() + 27 * HOUR));
    await s.router.handle([text("m3", "terceira")]);
    expect(s.conversationsList).toHaveLength(2);
    expect(s.turns[2]!.history).toEqual([]);
  });

  it("answers the same message id only once", async () => {
    const s = setup();
    await s.router.handle([text("dup", "oi"), text("dup", "oi")]);
    expect(s.turns).toHaveLength(1);
    expect(s.sent).toHaveLength(1);
  });

  it("answers an unknown sender once per window and never calls the agent", async () => {
    const s = setup();
    await s.router.handle([text("u1", "oi", "5511900000000")]);
    expect(s.turns).toHaveLength(0);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.to).toBe("+5511900000000");
    expect(s.sent[0]!.text.startsWith("Não reconheço este número")).toBe(true);
    s.setNow(new Date(T0.getTime() + 10 * 60_000));
    await s.router.handle([text("u2", "oi de novo", "5511900000000")]);
    expect(s.sent).toHaveLength(1);
  });

  it("transcribes audio, feeds the transcript to the agent and prefixes the reply", async () => {
    const transcribe = vi.fn(async () => "tomei o remédio");
    const s = setup({ transcribe });
    await s.router.handle([{ id: "a1", from: "558988161225", at: T0.toISOString(), kind: "audio", mediaId: "media1", mime: "audio/ogg" }]);
    expect(s.downloads).toEqual(["media1"]);
    expect(transcribe).toHaveBeenCalledWith(Buffer.from("a"), "audio/ogg");
    expect(s.turns[0]!.text).toBe("tomei o remédio");
    expect(s.sent[0]!.text).toBe("Entendi: “tomei o remédio”\n\nResposta.");
  });

  it("apologises when the audio download fails or there is no transcriber", async () => {
    const audio: InboundMessage = { id: "a2", from: "558988161225", at: T0.toISOString(), kind: "audio", mediaId: "m", mime: "audio/ogg" };
    const failing = setup({ download: { ok: false, error: "boom" } });
    await failing.router.handle([audio]);
    expect(failing.turns).toHaveLength(0);
    expect(failing.sent).toEqual([{ to: MARIA, text: APOLOGY }]);
    const none = setup({ noTranscribe: true });
    await none.router.handle([audio]);
    expect(none.turns).toHaveLength(0);
    expect(none.sent).toEqual([{ to: MARIA, text: APOLOGY }]);
  });

  it("treats a button with text as text and tells the caregiver images are unsupported", async () => {
    const s = setup();
    await s.router.handle([
      { id: "b1", from: "558988161225", at: T0.toISOString(), kind: "button", text: "Sim", replyId: "yes" },
      { id: "i1", from: "558988161225", at: T0.toISOString(), kind: "unsupported" },
    ]);
    expect(s.turns).toHaveLength(1);
    expect(s.turns[0]!.text).toBe("Sim");
    expect(s.sent.map((m) => m.text)).toEqual(["Resposta.", "Por enquanto eu só entendo texto e áudio."]);
  });

  it("apologises and does not throw when the agent throws", async () => {
    const s = setup({ agent: async () => { throw new Error("model down"); } });
    await expect(s.router.handle([text("e1", "oi")])).resolves.toBeUndefined();
    expect(s.sent).toEqual([{ to: MARIA, text: APOLOGY }]);
    expect(s.log).toHaveBeenCalled();
  });

  it("logs a gateway failure with the masked phone only and does not throw", async () => {
    const s = setup({ send: async () => { throw new Error("network"); } });
    await expect(s.router.handle([text("g1", "mensagem secreta")])).resolves.toBeUndefined();
    const logs = s.log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logs).toContain("whatsapp-router");
    expect(logs).toContain("+55…25");
    expect(logs).not.toContain("5589988161225");
    expect(logs).not.toContain("mensagem secreta");
  });

  it("sends nothing to a caregiver who did not consent to WhatsApp", async () => {
    const s = setup({ caregivers: [contact("c1", "Maria", MARIA, { consents_whatsapp: false })] });
    await s.router.handle([text("n1", "oi")]);
    expect(s.turns).toHaveLength(0);
    expect(s.sent).toHaveLength(0);
    expect(s.log).toHaveBeenCalled();
  });
});
