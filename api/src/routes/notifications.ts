import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Notifier } from "../notifications/notifier.js";
import { symptomAlertSchema, weeklySummarySchema } from "../notifications/summary.js";

/**
 * Called by the voice side (and by a weekly job): "this symptom was heard", "send the week".
 * Needs `Authorization: Bearer <INTERNAL_TOKEN>`: these routes cause messages to real phones.
 */
export function registerNotificationRoutes(app: FastifyInstance, notifier: Notifier, internalToken: string): void {
  const authorized = (request: FastifyRequest): boolean => {
    const given = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${internalToken}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  app.post("/api/internal/notifications/symptom", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const parsed = symptomAlertSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid body" });
    const results = await notifier.symptomAlert(parsed.data);
    if (!results) return reply.code(404).send({ error: "unknown person" });
    return { results };
  });

  app.post("/api/internal/notifications/weekly-summary", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const parsed = weeklySummarySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid body" });
    const results = await notifier.weeklySummary(parsed.data);
    if (!results) return reply.code(404).send({ error: "unknown person" });
    return { results };
  });
}
