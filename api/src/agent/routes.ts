import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bearerAuthorizer } from "../routes/authorize.js";
import type { PeopleDirectory } from "../voice/store.js";
import { executeProposal, type WritePort } from "./proposals.js";
import type { AgentStore } from "./store.js";

const Query = z.object({ caregiver_id: z.string().min(1) });
const Decide = z.object({ caregiver_id: z.string().min(1) });
const Body = z.object({ caregiver_id: z.string().min(1), feed: z.boolean().optional(), whatsapp: z.boolean().optional() });

/** What a caregiver chooses to receive from the agent: the web feed (default on) and WhatsApp (default off). */
export function registerAgentRoutes(app: FastifyInstance, o: { store: AgentStore; directory: PeopleDirectory; demoToken?: string; port?: WritePort; now?: () => Date }): void {
  const authorized = bearerAuthorizer(o.demoToken);
  app.register(async (scope) => {
    scope.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
      if (err instanceof z.ZodError) return reply.code(400).send({ error: "invalid_request", issues: err.issues });
      return reply.code(err.statusCode ?? 500).send({ error: err.statusCode && err.statusCode < 500 ? err.message : "internal_error" });
    });
    scope.addHook("onRequest", async (req, reply) => { if (req.method !== "OPTIONS" && !authorized(req)) return reply.code(401).send({ error: "unauthorized" }); });
    const member = async (personId: string, caregiverId: string) => (await o.directory.caregivers(personId)).some((c) => c.id === caregiverId);

    scope.get<{ Params: { personId: string }; Querystring: unknown }>("/api/persons/:personId/agent/preferences", async (req, reply) => {
      const { caregiver_id } = Query.parse(req.query);
      if (!(await member(req.params.personId, caregiver_id))) return reply.code(400).send({ error: "unknown_caregiver" });
      return o.store.getPrefs(caregiver_id);
    });
    scope.put<{ Params: { personId: string } }>("/api/persons/:personId/agent/preferences", async (req, reply) => {
      const b = Body.parse(req.body);
      if (!(await member(req.params.personId, b.caregiver_id))) return reply.code(400).send({ error: "unknown_caregiver" });
      const patch: { feed?: boolean; whatsapp?: boolean } = {};
      if (b.feed !== undefined) patch.feed = b.feed;
      if (b.whatsapp !== undefined) patch.whatsapp = b.whatsapp;
      return o.store.setPrefs(b.caregiver_id, patch);
    });

    // Confirm or cancel an action the agent proposed. Only the caregiver it was offered to, once, within 30 minutes.
    for (const decision of ["confirm", "cancel"] as const) {
      scope.post<{ Params: { personId: string; proposalId: string } }>(`/api/persons/:personId/agent/proposals/:proposalId/${decision}`, async (req, reply) => {
        const { caregiver_id } = Decide.parse(req.body);
        if (!o.port) return reply.code(404).send({ error: "not_found" });
        if (!(await member(req.params.personId, caregiver_id))) return reply.code(400).send({ error: "unknown_caregiver" });
        const found = await o.store.getProposal(req.params.proposalId);
        if (found && found.personId !== req.params.personId) return reply.code(404).send({ error: "not_found" });
        const r = await executeProposal(o.store, o.port, req.params.proposalId, caregiver_id, (o.now ?? (() => new Date()))(), decision);
        if (r.ok) return { ok: true, label: r.label, done: r.done };
        return reply.code(r.error === "not_found" ? 404 : 409).send({ error: r.error });
      });
    }
  });
}
