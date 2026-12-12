import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { phoneFieldSchema } from "@nolie/shared";
import { normalizeAccessCode } from "./codes.js";
import type { Onboarding } from "./service.js";
import { createGeocoder, type GeocodeOptions } from "./geocode.js";

const name = z.string().trim().min(1).max(80);
const signupSchema = z.object({
  name,
  callee: z.object({ name, phone: phoneFieldSchema }).nullable(),
  wait_s: z.union([z.literal(0), z.literal(5), z.literal(30), z.literal(60), z.literal(120), z.literal(180), z.literal(300)]),
  address: z.string().trim().min(3).max(200),
  city: z.string().trim().min(2).max(80),
});

const geocodeSchema = z.object({ lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180) });
const GEOCODE_STATUS = { not_found: 404, timeout: 504, unavailable: 502, busy: 429, too_many: 429 } as const;

/** The access code of `Authorization: Bearer <code>`, normalized; undefined when absent or malformed. */
export function bearerAccessCode(request: FastifyRequest): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? "");
  return m ? normalizeAccessCode(m[1]!) : undefined;
}

/** Answers that carry an access code must never be cached by a browser or a proxy. */
const noStore = (reply: FastifyReply) => reply.header("cache-control", "no-store");

/**
 * The evaluator signup (`/api/onboarding/*`, no shared token). `config` always exists so the web app can tell the
 * mode; every other route exists only in evaluator mode (with `onboarding`).
 */
export function registerOnboardingRoutes(app: FastifyInstance, onboarding: Onboarding | undefined, geocode: GeocodeOptions = {}): void {
  app.get("/api/onboarding/config", async () => onboarding
    ? { required: true, slots_left: await onboarding.slotsLeft(), whatsapp_number: onboarding.whatsappNumber }
    : { required: false, slots_left: null, whatsapp_number: null });

  if (!onboarding) return;

  // "Usar minha localização atual": public like the rest of the signup, limited per IP and over the whole process.
  // Neither the coordinates nor the answer are logged.
  const reverse = createGeocoder(geocode);
  app.post("/api/onboarding/geocode", async (request, reply) => {
    const parsed = geocodeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body" });
    const result = await reverse(request.ip, parsed.data);
    noStore(reply);
    if (!result.ok) return reply.code(GEOCODE_STATUS[result.error]).send({ error: result.error });
    return reply.send({ address: result.address, city: result.city });
  });

  app.post("/api/onboarding/start", async (request, reply) => {
    const parsed = signupSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body" });
    // `request.ip` is the forwarded client address: the app trusts the proxy in evaluator mode.
    const result = await onboarding.start(parsed.data, request.ip);
    if (!result.ok) return reply.code(result.error === "slots_full" ? 503 : 429).send({ error: result.error });
    const { ok: _ok, ...body } = result;
    return noStore(reply).send(body);
  });

  app.get<{ Params: { pendingId: string } }>("/api/onboarding/pending/:pendingId", async (request, reply) => {
    return noStore(reply).send(onboarding.status(request.params.pendingId));
  });

  app.post<{ Params: { pendingId: string } }>("/api/onboarding/enter/:pendingId", async (request, reply) => {
    const session = await onboarding.enter(request.params.pendingId);
    if (!session) return reply.code(409).send({ error: "cannot_enter" });
    return noStore(reply).send({ status: "done", ...session });
  });

  app.post("/api/onboarding/session", async (request, reply) => {
    const code = bearerAccessCode(request);
    const session = code ? await onboarding.session(code) : undefined;
    if (!session) return reply.code(401).send({ error: "unauthorized" });
    return noStore(reply).send(session);
  });

  app.post("/api/onboarding/leave", async (request, reply) => {
    const code = bearerAccessCode(request);
    // An inactive person is accepted too: a retry after a crash finishes the erasure.
    const person = code ? await onboarding.personOfAccess(code) : undefined;
    if (!code || !person) return reply.code(401).send({ error: "unauthorized" });
    try {
      await onboarding.retire(person.person_id);
    } catch (error) {
      // Already inactive: the code opens nothing any more and the expiry sweep finishes the erase within the hour.
      // Still active (or unreadable): a real failure, the browser keeps the session and can try again.
      const after = await onboarding.personOfAccess(code).catch(() => undefined);
      if (after?.demo?.active !== false) throw error;
      request.log.warn(`onboarding: leave of ${person.person_id} left to the expiry sweep (${error instanceof Error ? error.name : "error"})`);
      return reply.code(202).send({ status: "erasing" });
    }
    return { ok: true };
  });
}
