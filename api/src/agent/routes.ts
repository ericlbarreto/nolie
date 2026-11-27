import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bearerAuthorizer } from "../routes/authorize.js";
import type { PeopleDirectory } from "../voice/store.js";
import type { AgentStore } from "./store.js";

const Query = z.object({ caregiver_id: z.string().min(1) });
const Body = z.object({ caregiver_id: z.string().min(1), feed: z.boolean().optional(), whatsapp: z.boolean().optional() });

/** What a caregiver chooses to receive from the agent: the web feed (default on) and WhatsApp (default off). */
export function registerAgentRoutes(app: FastifyInstance, o: { store: AgentStore; directory: PeopleDirectory; demoToken?: string }): void {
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
  });
}
