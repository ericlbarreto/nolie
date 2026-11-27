import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bearerAuthorizer } from "../routes/authorize.js";
import type { FamilyAgent } from "../agent/agent.js";
import { FEED_TITLE } from "../agent/proactive/feed.js";
import { changed, type Deps } from "./engine.js";
import { newId, type ConversationRow, type PeopleDirectory } from "./store.js";

/**
 * Conversations of a caregiver with the family agent, under `/api/persons/:personId/agent/conversations`.
 * The agent answers from what was recorded (see `conversations.ts`); the question and the answer are stored.
 */
export interface ConversationRoutesOptions {
  deps: Deps;
  directory: PeopleDirectory;
  agent: FamilyAgent;
  demoToken?: string;
}

const NEW_TITLE = "Nova conversa";
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const Text = z.string().trim().min(1).max(1000);
const Create = z.object({ caregiver_id: z.string().min(1), text: Text.optional() });
const Append = z.object({ caregiver_id: z.string().min(1), text: Text });

export function registerConversationRoutes(host: FastifyInstance, o: ConversationRoutesOptions): void {
  const { deps, directory, agent } = o;
  const { store } = deps;
  const authorized = bearerAuthorizer(o.demoToken);

  host.register(async (app) => {
    app.addHook("onRequest", async (req, reply) => { if (req.method !== "OPTIONS" && !authorized(req)) return reply.code(401).send({ error: "unauthorized" }); });
    app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
      if (err instanceof z.ZodError) return reply.code(400).send({ error: "invalid_request", issues: err.issues });
      const code = err.statusCode ?? 500;
      if (code === 500) console.error("voice conversation route:", err.message);
      reply.code(code).send({ error: code === 500 ? "internal_error" : err.message });
    });

    const known = async (personId: string) => !!(await store.getElder(personId));
    const nameOf = async (personId: string) => new Map((await directory.caregivers(personId)).map((c) => [c.id, c.name]));

    const lastText = (c: ConversationRow) => { const m = c.messages[c.messages.length - 1]; return m ? (m.text ?? m.paragraphs?.[0] ?? "") : ""; };
    const summary = (c: ConversationRow, names: Map<string, string>) => ({
      id: c.id, title: c.title, created_at: c.created_at, updated_at: c.updated_at, caregiver_id: c.caregiver_id, caregiver_name: names.get(c.caregiver_id) ?? c.caregiver_id,
    });
    const full = (c: ConversationRow, names: Map<string, string>) => ({ ...summary(c, names), messages: c.messages });

    /** Stores the question and the agent's answer, and returns the conversation as stored. */
    async function ask(personId: string, c: ConversationRow, text: string) {
      const at = deps.now().toISOString();
      const turn = await agent.reply({ personId, text, history: c.messages, caregiverId: c.caregiver_id });
      const title = c.title === FEED_TITLE || c.messages.some((m) => m.from === "user") ? undefined : clip(text, 40);
      await store.appendConversationMessages(personId, c.id, [
        { id: newId("msg"), from: "user", at, text },
        { id: newId("msg"), from: "agent", at: deps.now().toISOString(), paragraphs: turn.paragraphs, ...(turn.blocks.length ? { blocks: turn.blocks } : {}) },
      ], { updated_at: at, ...(title ? { title } : {}) });
      changed(deps, personId);
      return (await store.getConversation(personId, c.id))!;
    }

    app.get<{ Params: { personId: string } }>("/api/persons/:personId/agent/conversations", async (req, reply) => {
      if (!(await known(req.params.personId))) return reply.code(404).send({ error: "person_not_found" });
      const names = await nameOf(req.params.personId);
      return { items: (await store.conversationsOf(req.params.personId)).map((c) => ({ ...summary(c, names), preview: clip(lastText(c), 80) })) };
    });

    app.post<{ Params: { personId: string } }>("/api/persons/:personId/agent/conversations", async (req, reply) => {
      const { personId } = req.params;
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      const b = Create.parse(req.body);
      const names = await nameOf(personId);
      if (!names.has(b.caregiver_id)) return reply.code(400).send({ error: "unknown_caregiver" });
      const at = deps.now().toISOString();
      const row: ConversationRow = { id: newId("conv"), elder_id: personId, caregiver_id: b.caregiver_id, title: NEW_TITLE, created_at: at, updated_at: at, messages: [] };
      await store.insertConversation(row);
      return full(b.text ? await ask(personId, row, b.text) : row, names);
    });

    app.get<{ Params: { personId: string; cid: string } }>("/api/persons/:personId/agent/conversations/:cid", async (req, reply) => {
      const c = await store.getConversation(req.params.personId, req.params.cid);
      return c ? full(c, await nameOf(req.params.personId)) : reply.code(404).send({ error: "conversation_not_found" });
    });

    app.post<{ Params: { personId: string; cid: string } }>("/api/persons/:personId/agent/conversations/:cid/messages", async (req, reply) => {
      const { personId } = req.params;
      const b = Append.parse(req.body);
      const c = await store.getConversation(personId, req.params.cid);
      if (!c) return reply.code(404).send({ error: "conversation_not_found" });
      const names = await nameOf(personId);
      if (!names.has(b.caregiver_id)) return reply.code(400).send({ error: "unknown_caregiver" });
      return full(await ask(personId, c, b.text), names);
    });

    app.delete<{ Params: { personId: string; cid: string } }>("/api/persons/:personId/agent/conversations/:cid", async (req, reply) =>
      (await store.deleteConversation(req.params.personId, req.params.cid)) ? { ok: true } : reply.code(404).send({ error: "conversation_not_found" }));
  });
}
