import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Onboarding } from "./service.js";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * The operator's reset (evaluator mode with DEMO_ADMIN_TOKEN only): `POST /api/admin/demo/reset` retires and
 * erases every demo Seu José. Bearer `DEMO_ADMIN_TOKEN`, compared over SHA-256 digests in constant time.
 * An evaluator's access code is not an admin token. The body is ignored.
 */
export function registerDemoAdminRoutes(app: FastifyInstance, onboarding: Onboarding, token: string): void {
  const expected = digest(token);
  app.post("/api/admin/demo/reset", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const given = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")?.[1];
    if (!given || !timingSafeEqual(digest(given), expected)) return reply.code(401).send({ error: "unauthorized" });
    const { retired, finished, failed } = await onboarding.resetAll();
    app.log.info(`admin reset: ${retired} demo persons retired, ${finished} finished, ${failed} failed`);
    return { retired, finished, failed };
  });
}
