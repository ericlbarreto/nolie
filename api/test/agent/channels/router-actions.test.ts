import { describe, expect, it, vi } from "vitest";
import { createChannelRouter, type ConversationPort } from "../../../src/agent/channels/whatsapp/router.js";
import type { FamilyAgent, Reply, Turn } from "../../../src/agent/agent.js";
import type { ClarifyPort } from "../../../src/agent/clarify/port.js";
import { executeProposal, type WritePort } from "../../../src/agent/proposals.js";
import { createMemoryAgentStore } from "../memory-store.js";
import type { InboundMessage } from "../../../src/agent/channels/whatsapp/inbound.js";
import type { WhatsAppGateway } from "../../../src/agent/channels/whatsapp/gateway.js";
import type { ContactRow, ConversationMessage, ConversationRow, PeopleDirectory } from "../../../src/voice/store.js";

const MARIA = "+5589988161225";
const T0 = new Date("2026-11-27T12:00:00.000Z");
const MIN = 60_000;
const OPTIONS = [
  { id: "m1", name: "Losartana", dose: "50 mg" },
  { id: "m2", name: "Metformina", dose: "850 mg" },
];

const contact = (id: string, name: string, phone: string): ContactRow =>
  ({ id, elder_id: "p1", name, phone, role: "filha", is_checker: true, checker_order: 1 });

async function setup(o: { resolve?: ClarifyPort["resolve"]; clarification?: boolean; proposal?: boolean; shown?: boolean; transcript?: string } = {}) {
  let clock = T0;
  const turns: Turn[] = [];
  const agent: FamilyAgent = {
    async reply(t) { turns.push({ ...t }); return { paragraphs: ["Resposta."], blocks: [], source: "agent" } as Reply; },
  };
  const sent: string[] = [];
  const gateway: WhatsAppGateway = {
    async sendText(_to, text) { sent.push(text); return { ok: true, id: "w" }; },
    async sendTemplate() { return { ok: true, id: "t" }; },
    async downloadMedia() { return { ok: true, data: Buffer.from("a"), mime: "audio/ogg" }; },
    sent: () => sent.length,
  };
  const store = createMemoryAgentStore();
  const directory: PeopleDirectory = {
    async person() { return { id: "p1", name: "Seu José" }; },
    async caregivers() { return [contact("c1", "Maria", MARIA)]; },
    async profile() { return undefined; },
    async updateProfile() { return false; },
  };
  const rows: ConversationRow[] = [];
  const conversations: ConversationPort = {
    async open(personId, caregiverId, now) {
      if (rows[0]) return structuredClone(rows[0]);
      const c: ConversationRow = { id: "conv1", elder_id: personId, caregiver_id: caregiverId, title: "Nova conversa", created_at: now.toISOString(), updated_at: now.toISOString(), messages: [] };
      rows.push(c);
      return structuredClone(c);
    },
    async append(_p, id, messages: ConversationMessage[], at) { const c = rows.find((x) => x.id === id)!; c.messages.push(...messages); c.updated_at = at; },
  };
  const resolved: Array<{ eventId: string; choice: { medication_id?: string; medication_name?: string } }> = [];
  const clarify: ClarifyPort = {
    async held() { return []; },
    async resolve(eventId, choice) { resolved.push({ eventId, choice }); return o.resolve ? o.resolve(eventId, choice) : "ok"; },
  };
  const created: string[] = [];
  const port: WritePort = { async createTask(_p, text) { created.push(text); }, async claimTask() { return true; }, async markDone() { return true; } };
  const saved: Array<{ personId: string; caregiverId: string; transcript: string; at: Date }> = [];
  if (o.clarification !== false) await store.claimClarification({ eventId: "e1", personId: "p1", caregiverId: "c1", options: OPTIONS, quote: "faltou o remédio", askedAt: T0 });
  if (o.proposal) {
    const p = await store.createProposal({ personId: "p1", caregiverId: "c1", kind: "create_task", payload: { text: "Ligar para a farmácia" }, label: "Criar a tarefa “Ligar para a farmácia”", createdAt: T0, expiresAt: new Date(T0.getTime() + 30 * MIN) });
    // The proposal was shown to the caregiver in this conversation (the confirm block of the latest agent message), unless the test says otherwise.
    if (o.shown !== false) rows.push({ id: "conv1", elder_id: "p1", caregiver_id: "c1", title: "Nova conversa", created_at: T0.toISOString(), updated_at: T0.toISOString(), messages: [{ id: "a1", from: "agent", at: T0.toISOString(), paragraphs: ["Posso criar?"], blocks: [{ type: "confirm", proposal_id: p.id, label: "criar a tarefa" }] }] });
  }
  const log = vi.fn();
  const router = createChannelRouter({
    agent, gateway, store, directory, conversations, personIds: async () => ["p1"],
    transcribe: async () => o.transcript ?? "O médico disse para continuar a Losartana e voltar em dois meses",
    clarify,
    proposals: { execute: (id, caregiverId, decision) => executeProposal(store, port, id, caregiverId, clock, decision) },
    consultations: { async save(c) { saved.push(c); } },
    now: () => clock, log,
  });
  let n = 0;
  const say = (body: string) => router.handle([{ id: `m${++n}`, from: "558988161225", at: T0.toISOString(), kind: "text", text: body } as InboundMessage]);
  const voice = () => router.handle([{ id: `m${++n}`, from: "558988161225", at: T0.toISOString(), kind: "audio", mediaId: "media1", mime: "audio/ogg" } as InboundMessage]);
  return { say, voice, get rowsRef() { return rows[0]!; }, rows, turns, sent, store, resolved, created, saved, log, setNow: (d: Date) => { clock = d; } };
}

describe("router: clarification answers", () => {
  it("resolves with the second option, replies and does not call the agent", async () => {
    const s = await setup();
    await s.say("2");
    expect(s.resolved).toEqual([{ eventId: "e1", choice: { medication_id: "m2" } }]);
    expect(s.sent).toEqual(["Anotei: Metformina 850 mg. Vou seguir com o pedido."]);
    expect(s.turns).toHaveLength(0);
    expect(await s.store.openClarificationFor("c1", T0)).toBeUndefined();
  });

  it("asks for the name on 'Outro' and resolves with the typed name", async () => {
    const s = await setup();
    await s.say("3");
    expect(s.sent).toEqual(["Qual é o nome do remédio?"]);
    expect((await s.store.openClarificationFor("c1", T0))!.awaitingName).toBe(true);
    await s.say("Sinvastatina");
    expect(s.resolved).toEqual([{ eventId: "e1", choice: { medication_name: "Sinvastatina" } }]);
    expect(s.sent[1]).toBe("Anotei: Sinvastatina. Vou seguir com o pedido.");
    expect(s.turns).toHaveLength(0);
  });

  it("sends a normal question to the agent and keeps the clarification open", async () => {
    const s = await setup();
    await s.say("Como ele passou a noite?");
    expect(s.turns).toHaveLength(1);
    expect(s.resolved).toHaveLength(0);
    expect(await s.store.openClarificationFor("c1", T0)).toBeDefined();
  });

  it("says so when someone else already resolved it", async () => {
    const s = await setup({ resolve: async () => "not_waiting" });
    await s.say("1");
    expect(s.sent).toEqual(["Esse recado já foi resolvido por outra pessoa."]);
    expect(await s.store.openClarificationFor("c1", T0)).toBeUndefined();
    expect(s.turns).toHaveLength(0);
  });
});

describe("router: proposals", () => {
  it("does not confirm a proposal the caregiver was not just shown here: 'sim' goes to the agent", async () => {
    const web = await setup({ clarification: false, proposal: true, shown: false }); // made on the web, not in this conversation
    await web.say("sim");
    expect(web.created).toHaveLength(0);
    expect(web.turns).toHaveLength(1);
    expect(web.turns[0]!.text).toBe("sim");

    const other = await setup({ clarification: false, proposal: true });
    other.rowsRef.messages.push({ id: "a2", from: "agent", at: T0.toISOString(), paragraphs: ["Quer que eu mostre um gráfico?"] }); // a later message without the block
    await other.say("sim");
    expect(other.created).toHaveLength(0);
    expect(other.turns).toHaveLength(1);
  });

  it("does not take 'pode' or 'isso' as a confirmation", async () => {
    const s = await setup({ clarification: false, proposal: true });
    await s.say("pode");
    await s.say("isso");
    expect(s.created).toHaveLength(0);
    expect(s.turns).toHaveLength(2);
  });

  it("confirms once with 'sim', then a second 'sim' goes to the agent; 'não' cancels", async () => {
    const s = await setup({ clarification: false, proposal: true });
    await s.say("sim");
    expect(s.created).toEqual(["Ligar para a farmácia"]);
    expect(s.sent).toEqual(["Feito: Criar a tarefa “Ligar para a farmácia”."]);
    await s.say("sim");
    expect(s.turns).toHaveLength(1);
    expect(s.created).toHaveLength(1);

    const c = await setup({ clarification: false, proposal: true });
    await c.say("não");
    expect(c.sent).toEqual(["Tudo bem, cancelei."]);
    expect(c.created).toHaveLength(0);
    expect(c.turns).toHaveLength(0);
  });
});

describe("router: consultation mode", () => {
  it("asks for consent, saves the next voice note as text and clears the mode", async () => {
    const s = await setup({ clarification: false });
    await s.say("consulta: com a Dra. Ana");
    expect(s.sent[0]).toBe("Pode mandar o áudio da consulta. Antes: você tem o consentimento do idoso e do médico para gravar? Se sim, mande o áudio agora. Eu guardo só o texto do que foi dito, nunca o áudio.");
    expect((await s.store.getMode("c1"))!.mode).toBe("consultation");
    await s.voice();
    expect(s.saved).toEqual([{ personId: "p1", caregiverId: "c1", transcript: "O médico disse para continuar a Losartana e voltar em dois meses", at: T0 }]);
    expect(s.sent[1]).toBe("Guardei o que foi dito na consulta (12 palavras). Pergunte quando quiser, por exemplo: o que o médico disse?");
    expect(await s.store.getMode("c1")).toBeUndefined();
    expect(s.turns).toHaveLength(0);
    expect(s.log.mock.calls.flat().join(" ")).not.toContain("Losartana");
  });

  it("does not enter the mode for an ordinary question that starts with the word", async () => {
    const s = await setup({ clarification: false });
    await s.say("Consulta de amanhã é que horas?");
    expect(await s.store.getMode("c1")).toBeUndefined();
    expect(s.turns).toHaveLength(1);
    expect(s.sent).toEqual(["Resposta."]);
  });

  it("enters the mode for 'consulta - ...' and for the bare word", async () => {
    for (const t of ["consulta - Dra. Ana", "Consulta", "consulta—cardio"]) {
      const s = await setup({ clarification: false });
      await s.say(t);
      expect((await s.store.getMode("c1"))?.mode).toBe("consultation");
    }
  });

  it("treats a voice note after 31 minutes as a question", async () => {
    const s = await setup({ clarification: false });
    await s.say("Consulta");
    s.setNow(new Date(T0.getTime() + 31 * MIN));
    await s.voice();
    expect(s.saved).toHaveLength(0);
    expect(s.turns).toHaveLength(1);
  });
});

describe("router: expiry and edge cases", () => {
  it("does not read a name from a confirm word while a name is awaited, and keeps the clarification", async () => {
    const s = await setup({ proposal: true });
    await s.say("3");
    await s.say("sim");
    expect(s.created).toEqual(["Ligar para a farmácia"]);
    expect(s.resolved).toHaveLength(0);
    expect((await s.store.openClarificationFor("c1", T0))!.awaitingName).toBe(true);
    await s.say("não sei");
    expect(s.turns).toHaveLength(1);
    expect(s.resolved).toHaveLength(0);
    expect(await s.store.openClarificationFor("c1", T0)).toBeDefined();
  });

  it("ignores a clarification asked more than 24 h ago: '1' goes to the agent", async () => {
    const s = await setup();
    s.setNow(new Date(T0.getTime() + 25 * 3600_000));
    await s.say("1");
    expect(s.resolved).toHaveLength(0);
    expect(s.turns).toHaveLength(1);
  });

  it("ignores a proposal older than 30 minutes", async () => {
    const s = await setup({ clarification: false, proposal: true });
    s.setNow(new Date(T0.getTime() + 31 * MIN));
    await s.say("sim");
    expect(s.created).toHaveLength(0);
    expect(s.turns).toHaveLength(1);
  });

  it("asks again for an empty transcript in consultation mode, keeps the mode and skips the agent", async () => {
    const s = await setup({ clarification: false, transcript: "" });
    await s.say("consulta");
    await s.voice();
    expect(s.sent[1]).toBe("Não consegui entender o áudio. Pode mandar de novo?");
    expect(await s.store.getMode("c1")).toBeDefined();
    expect(s.saved).toHaveLength(0);
    expect(s.turns).toHaveLength(0);
  });
});
