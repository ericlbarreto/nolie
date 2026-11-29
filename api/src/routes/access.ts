import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Repository } from "../db/repository.js";
import { hashAccessCode } from "../onboarding/codes.js";
import { bearerAccessCode } from "../onboarding/routes.js";
import type { ClipStore } from "../services/clips.js";

/**
 * Evaluator mode (ONBOARDING_REQUIRED=1): the API denies everything by default. An evaluator's access code
 * (`Authorization: Bearer <code>`) opens their own Seu José and nothing else; the audio of a fall and the `.ics`
 * downloads open from a signed link instead, because an `<audio src>` or a plain link cannot send a header.
 *
 * Every `/api/*` and `/ws/*` route must be classified in `RULES`. A route nobody classified answers 403 even to a
 * valid code, so a new route stays closed until someone decides who may reach it.
 */

/** Who a request speaks for: the demo person (the evaluator's Seu José) its code or signed link opens. */
export interface Access {
  personId: string;
}

/** How long a signed link (the clip's audio, an `.ics`) works. */
export const SIGNED_URL_TTL_S = 30 * 60;

/** "Used now" is written at most this often per person (the idle expiry reads it), not on every request. */
const TOUCH_EVERY_MS = 10 * 60_000;

declare module "fastify" {
  interface FastifyRequest {
    /** Evaluator mode: who the request speaks for, once the access guard let it through. Null otherwise. */
    access: Access | null;
  }
  interface FastifyInstance {
    /** Evaluator mode only: who a request speaks for (its Bearer code, or a signed link on the audio and `.ics` routes). */
    resolveAccess?: (request: FastifyRequest) => Promise<Access | null>;
    /** Evaluator mode only: the person an access code opens (null when unknown or no longer active). The live channels use it. */
    accessFromCode?: (code: string) => Promise<Access | null>;
    /** Evaluator mode only: "used now" for this demo person (written at most every 10 minutes; never throws). */
    markDemoUsed?: (personId: string) => Promise<void>;
    /** Evaluator mode only: a link to `path` that works without a header for `personId`, for `ttlS` seconds (default 30 min). */
    signedUrl?: (path: string, personId: string, ttlS?: number) => string;
  }
}

/** Signs and checks the links of the audio and `.ics` routes: `path?p=<person>&exp=<unix s>&sig=<HMAC>`. */
export function urlSigner(secret: string, now: () => Date) {
  const mac = (path: string, personId: string, exp: number) =>
    createHmac("sha256", secret).update(`signed-url:${path}\n${personId}\n${exp}`).digest("base64url");
  return {
    signedUrl(path: string, personId: string, ttlS: number = SIGNED_URL_TTL_S): string {
      const exp = Math.floor(now().getTime() / 1000) + ttlS;
      return `${path}?p=${encodeURIComponent(personId)}&exp=${exp}&sig=${mac(path, personId, exp)}`;
    },
    /** The person a signed link was made for, when it is genuine, for this very path, and not expired. */
    verify(path: string, query: unknown): string | undefined {
      const { p, exp, sig } = (query ?? {}) as Record<string, unknown>;
      if (typeof p !== "string" || typeof exp !== "string" || typeof sig !== "string" || !/^\d{1,12}$/.test(exp)) return undefined;
      if (Number(exp) * 1000 < now().getTime()) return undefined;
      const expected = Buffer.from(mac(path, p, Number(exp)));
      const given = Buffer.from(sig);
      return given.length === expected.length && timingSafeEqual(given, expected) ? p : undefined;
    },
  };
}

type Owners = (request: FastifyRequest) => Promise<Array<string | undefined>>;

/**
 * - `public`: no code (it has its own protection or carries no one's data).
 * - `closed`: 403 to everyone (test routes, any `/ws/` path that is not a live channel).
 * - `any`: any valid code; the data it touches is named in the body or the query (checked by `preHandler`).
 * - `person`: the route's `:personId` (or `:id`) must be the code's person.
 * - `owned`: a resource by id; its owner must be the code's person. `signed`: a signed link opens it too.
 */
type Rule =
  | { kind: "public" }
  | { kind: "closed" }
  | { kind: "any" }
  | { kind: "person"; param: "personId" | "id" }
  | { kind: "owned"; owners: Owners; signed?: boolean };

export interface AccessGuardOptions {
  repo: Repository;
  clips: ClipStore;
  /** ACCESS_SECRET: the key of the access codes and of the signed links. */
  secret: string;
  now: () => Date;
}

const param = (request: FastifyRequest, name: string): string => String((request.params as Record<string, unknown>)[name] ?? "");
const deny401 = (reply: FastifyReply) => reply.code(401).send({ error: "unauthorized" });
const deny403 = (reply: FastifyReply) => reply.code(403).send({ error: "forbidden" });

/** Registers the guard. Call it in `buildApp` after CORS (so refusals carry the CORS headers) and before any route. */
export function registerAccessGuard(app: FastifyInstance, o: AccessGuardOptions): void {
  const signer = urlSigner(o.secret, o.now);
  const store = () => app.voice?.store;
  const voiceOwner = (find: (id: string) => Promise<{ elder_id: string } | undefined | null> | undefined, id: string) =>
    (find(id) ?? Promise.resolve(undefined)).then((row) => (row ? [row.elder_id] : []));

  const incidentOwner: Owners = async (r) => {
    const incident = await o.repo.getIncident(param(r, "id"));
    return incident ? [incident.person_id] : [];
  };
  // A clip is found by its id; the wristband picked it, so it may exist on several devices.
  const clipOwners: Owners = async (r) =>
    Promise.all(o.clips.find(param(r, "clipId")).map(async (clip) => (await o.repo.getDevice(clip.device_id))?.person_id));
  const utteranceOwner: Owners = (r) => voiceOwner((id) => store()?.getUtterance(id), param(r, "id"));
  const eventOwner: Owners = (r) => voiceOwner((id) => store()?.getEvent(id), param(r, "id"));
  const actionOwner: Owners = (r) => voiceOwner((id) => store()?.getAction(id), param(r, "id"));
  const appointmentOwner: Owners = (r) => voiceOwner((id) => store()?.getAppointment(id), param(r, "id"));
  const icsOwner: Owners = (r) => voiceOwner((id) => store()?.getAppointment(id), param(r, "file").replace(/\.ics$/, ""));

  const PUBLIC: Rule = { kind: "public" };
  const CLOSED: Rule = { kind: "closed" };
  /** First match wins; matched against the route's pattern (`request.routeOptions.url`), not the raw URL. */
  const RULES: Array<[RegExp, Rule]> = [
    [/^\/health$/, PUBLIC],
    // The signup; `session` and `leave` check the code themselves (and `leave` accepts an inactive one).
    [/^\/api\/onboarding\//, PUBLIC],
    // The operator's reset: its own bearer (DEMO_ADMIN_TOKEN), checked by the route.
    [/^\/api\/admin\//, PUBLIC],
    // Provider callbacks: each one checks the provider's signature.
    [/^\/api\/webhooks\//, PUBLIC],
    // Server to server, behind INTERNAL_TOKEN. (The notification routes are not registered in evaluator mode: app.ts.)
    [/^\/api\/internal\//, PUBLIC],
    // The caregiver link pages and decisions (their own one-time token), the Google redirect (`state`), the module's health.
    [/^\/api\/voice\/(health$|c\/:token$|v1\/check\/:token\/|oauth\/google\/callback$)/, PUBLIC],
    [/^\/api\/persons\/:personId(\/|$)/, { kind: "person", param: "personId" }],
    [/^\/api\/voice\/v1\/elders\/:id(\/|$)/, { kind: "person", param: "id" }],
    [/^\/api\/incidents\/:id(\/(ack|resolve|false-alarm))?$/, { kind: "owned", owners: incidentOwner }],
    [/^\/api\/clips\/:clipId$/, { kind: "owned", owners: clipOwners }],
    [/^\/api\/clips\/:clipId\/audio\.wav$/, { kind: "owned", owners: clipOwners, signed: true }],
    [/^\/api\/voice\/v1\/utterances\/:id$/, { kind: "owned", owners: utteranceOwner }],
    [/^\/api\/voice\/v1\/events\/:id\/(confirm|reject)$/, { kind: "owned", owners: eventOwner }],
    [/^\/api\/voice\/v1\/actions\/:id\/(retry|cancel)$/, { kind: "owned", owners: actionOwner }],
    [/^\/api\/voice\/v1\/appointments\/:id\/checklist$/, { kind: "owned", owners: appointmentOwner }],
    [/^\/api\/voice\/v1\/appointments\/:file$/, { kind: "owned", owners: icsOwner, signed: true }],
    // The elder is `elder_id` in the body (text) or the query (audio): checked in `preHandler`.
    [/^\/api\/voice\/v1\/ingest\/(text|audio)$/, { kind: "any" }],
    // Speech synthesis of a short text: no one's data, but it costs money.
    [/^\/api\/voice\/v1\/tts$/, { kind: "any" }],
    // Test routes (the server also refuses DEV_ENDPOINTS and the voice dev tools in this mode).
    [/^\/api\/voice\/v1\/dev\//, CLOSED],
    [/^\/api\/dev\//, CLOSED],
    // The live channels: a browser cannot send a header on a WebSocket, so the upgrade passes and the socket's first
    // message carries the code (ws/live-auth.ts: nothing is read before it, a wrong or missing code closes with 4401).
    [/^\/ws\/(dashboard|device|phone)$/, PUBLIC],
    [/^\/ws\//, CLOSED],
  ];
  const ruleOf = (route: string | undefined): Rule | undefined => (route ? RULES.find(([re]) => re.test(route))?.[1] : undefined);
  const pathOf = (request: FastifyRequest) => request.url.split("?")[0] ?? "";
  const guarded = (route: string | undefined) => !!route && (route.startsWith("/api/") || route.startsWith("/ws/") || route === "/health");

  const touched = new Map<string, number>();
  /** "Used now" (the idle expiry reads it): an access code, a live socket, an inbound WhatsApp from the owner. */
  const markDemoUsed = async (personId: string): Promise<void> => {
    const at = o.now();
    if ((touched.get(personId) ?? -Infinity) + TOUCH_EVERY_MS > at.getTime()) return;
    touched.set(personId, at.getTime());
    await o.repo.touchDemoPerson(personId, at).catch(() => undefined);
  };
  const accessFromCode = async (code: string): Promise<Access | null> => {
    const person = await o.repo.findDemoPersonByAccessHash(hashAccessCode(o.secret, code));
    // The lookup returns retired persons too: a code of someone who left opens nothing.
    if (!person?.demo?.active) return null;
    await markDemoUsed(person.person_id);
    return { personId: person.person_id };
  };

  const resolveAccess = async (request: FastifyRequest): Promise<Access | null> => {
    const code = bearerAccessCode(request);
    if (code) return accessFromCode(code);
    if (request.headers.authorization !== undefined) return null; // some other token (DEMO_TOKEN, LOCATION_TOKEN...)
    const rule = ruleOf(request.routeOptions.url);
    if (rule?.kind !== "owned" || !rule.signed || (request.method !== "GET" && request.method !== "HEAD")) return null;
    const personId = signer.verify(pathOf(request), request.query);
    if (!personId) return null;
    const person = await o.repo.getPerson(personId);
    return person?.demo?.active ? { personId } : null;
  };

  app.decorateRequest("access", null);
  app.decorate("resolveAccess", resolveAccess);
  app.decorate("accessFromCode", accessFromCode);
  app.decorate("markDemoUsed", markDemoUsed);
  app.decorate("signedUrl", (path: string, personId: string, ttlS?: number) => signer.signedUrl(path, personId, ttlS));

  app.addHook("onRequest", async (request, reply) => {
    // CORS preflights carry no credentials; @fastify/cors answers them on its wildcard route. An explicit OPTIONS
    // route is guarded like any other.
    if (request.method === "OPTIONS" && request.routeOptions.url === "*") return;
    const route = request.routeOptions.url;
    // No route: Fastify answers 404 without reaching any data. Outside /api and /ws: the lab pages (Task 7 turns them off).
    if (!guarded(route)) return;
    const rule = ruleOf(route);
    if (rule?.kind === "public") return;
    const access = await resolveAccess(request);
    if (!access) return deny401(reply);
    request.access = access;
    if (!rule || rule.kind === "closed") return deny403(reply);
    if (rule.kind === "person" && param(request, rule.param) !== access.personId) return deny403(reply);
    if (rule.kind === "owned") {
      const owners = await rule.owners(request);
      // Not found anywhere: the route answers its own 404. Found, but someone else's: 403.
      if (owners.length && !owners.includes(access.personId)) return deny403(reply);
    }
  });

  // Ids named in the body or the query (the body is parsed only now): the elder, a caregiver, a phrase to correct.
  app.addHook("preHandler", async (request, reply) => {
    const access = request.access;
    if (!access) return;
    const sources = [request.query, request.body].filter((s): s is Record<string, unknown> => !!s && typeof s === "object" && !Buffer.isBuffer(s));
    const caregivers = [param(request, "caregiverId"), ...sources.map((s) => s.caregiver_id)].filter((v) => v !== "" && v !== undefined);
    for (const s of sources) {
      if (s.elder_id !== undefined && s.elder_id !== access.personId) return deny403(reply);
      if (s.corrects_utterance_id !== undefined && s.corrects_utterance_id !== null) {
        if (typeof s.corrects_utterance_id !== "string") return deny403(reply);
        const owner = (await store()?.getUtterance(s.corrects_utterance_id))?.elder_id;
        if (owner !== undefined && owner !== access.personId) return deny403(reply);
      }
    }
    if (caregivers.length) {
      const members = new Set((await o.repo.listMemberships(access.personId)).map((m) => m.caregiver_id));
      if (caregivers.some((c) => typeof c !== "string" || !members.has(c))) return deny403(reply);
    }
  });
}
