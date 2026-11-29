import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { locationReportSchema } from "@nolie/shared";
import type { EventBus } from "../services/bus.js";
import type { LocationStore } from "../services/locations.js";

function tokenMatches(request: FastifyRequest, token: string): boolean {
  const given = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Location from the person's phone over plain HTTP, so an iPhone Shortcut can
 * post it without any app (docs/23-phone-connection.md). DELETE forgets it when the phone stops sharing.
 * If `token` is set, requests must send `Authorization: Bearer <token>`.
 * This is a demo-grade secret, not real authentication.
 */
export function registerLocationRoutes(
  app: FastifyInstance,
  bus: EventBus,
  store: LocationStore,
  token?: string,
): void {
  app.post<{ Params: { personId: string } }>(
    "/api/persons/:personId/location",
    async (request, reply) => {
      if (token && !tokenMatches(request, token)) {
        return reply.code(401).send({ error: "unauthorized" });
      }

      const parsed = locationReportSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid location" });
      }

      const now = new Date().toISOString();
      const captured_at = parsed.data.captured_at ?? now;
      store.set(request.params.personId, {
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        accuracy_m: parsed.data.accuracy_m,
        captured_at,
        received_at: now,
      });
      bus.publish({
        source: "phone",
        received_at: now,
        event: {
          type: "location",
          lat: parsed.data.lat,
          lng: parsed.data.lng,
          accuracy_m: parsed.data.accuracy_m,
          captured_at,
        },
      }, { personId: request.params.personId }); // evaluator mode: only this person's dashboard gets it
      return { ok: true };
    },
  );

  app.get<{ Params: { personId: string } }>(
    "/api/persons/:personId/location",
    async (request, reply) => {
      if (token && !tokenMatches(request, token)) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      const location = store.get(request.params.personId);
      if (!location) return reply.code(404).send({ error: "no location yet" });
      const age_s = Math.max(0, Math.round((Date.now() - Date.parse(location.captured_at)) / 1000));
      return { ...location, age_s };
    },
  );

  // "Parar de compartilhar": the last point is forgotten, so a later alert cannot use it.
  app.delete<{ Params: { personId: string } }>(
    "/api/persons/:personId/location",
    async (request, reply) => {
      if (token && !tokenMatches(request, token)) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      store.delete(request.params.personId);
      return reply.code(204).send();
    },
  );
}
