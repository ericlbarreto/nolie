import { timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";

/** `Authorization: Bearer <token>` check shared by the dashboard routes. With no token configured every request passes (local development). */
export function bearerAuthorizer(token: string | undefined): (request: FastifyRequest) => boolean {
  return (request) => {
    if (!token) return true;
    const given = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${token}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
}
