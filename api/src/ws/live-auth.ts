import type { RawData, WebSocket } from "ws";
import { z } from "zod";
import type { Repository } from "../db/repository.js";
import type { Access } from "../routes/access.js";

/**
 * Evaluator mode (ONBOARDING_REQUIRED=1): how the live channels (`/ws/dashboard`, `/ws/device`, `/ws/phone`) know
 * whose Seu José a socket speaks for. A browser cannot put a header on a WebSocket, so the upgrade passes the access
 * guard (routes/access.ts) and the socket's FIRST message carries the code: `{type:"auth", access}`.
 */

/** Close code: the access code was refused, never came, or stopped working (the web app treats it as "session expired"). */
export const WS_UNAUTHORIZED = 4401;
/** Close code: a valid code, but the wristband socket named a wristband that is not the evaluator's own. */
export const WS_FORBIDDEN = 4403;
/** Close code: too much arrived while the code was being checked. */
const WS_POLICY = 1008;
/** The code must arrive within this long after the socket opens. */
export const AUTH_TIMEOUT_MS = 5_000;
/** What may wait (a clip the wristband starts sending right after the code) while the code is checked. */
const MAX_PENDING_BYTES = 5 * 1024 * 1024;

const authSchema = z.object({
  type: z.literal("auth"),
  access: z.string().min(1).max(256),
  /** The wristband socket only: which of the evaluator's wristbands this is (default: their wristband). */
  device_id: z.string().min(1).optional(),
});
export type AuthMessage = z.infer<typeof authSchema>;

export type LiveKind = "dashboard" | "device" | "phone";

/** The authenticated sockets of each demo person, so the dashboard reaches only its own and a retirement closes them all. */
export class LiveSockets {
  private readonly byPerson = new Map<string, Map<WebSocket, LiveKind>>();
  /** Persons retired while this server runs: a socket whose code was checked just before the retirement is refused. */
  private readonly retired = new Set<string>();

  /** False when the person was retired meanwhile. The socket leaves the list when it closes. */
  add(personId: string, kind: LiveKind, socket: WebSocket): boolean {
    if (this.retired.has(personId)) return false;
    let sockets = this.byPerson.get(personId);
    if (!sockets) this.byPerson.set(personId, (sockets = new Map()));
    sockets.set(socket, kind);
    socket.once("close", () => {
      sockets.delete(socket);
      if (sockets.size === 0 && this.byPerson.get(personId) === sockets) this.byPerson.delete(personId);
    });
    return true;
  }

  of(personId: string, kind: LiveKind): WebSocket[] {
    return [...(this.byPerson.get(personId) ?? [])].filter(([, k]) => k === kind).map(([s]) => s);
  }

  /** Whether any socket of this kind is open (the dashboard skips the owner lookup when none is). */
  any(kind: LiveKind): boolean {
    for (const sockets of this.byPerson.values()) for (const k of sockets.values()) if (k === kind) return true;
    return false;
  }

  /** The person was retired (left or expired): every socket of theirs closes with 4401. */
  closePerson(personId: string): void {
    this.retired.add(personId);
    for (const socket of this.byPerson.get(personId)?.keys() ?? []) socket.close(WS_UNAUTHORIZED, "access ended");
  }
}

/** What the live channels need in evaluator mode. Absent in mode "0" (the channels behave as before). */
export interface LiveAuth {
  sockets: LiveSockets;
  /** The person an access code opens (null when unknown or retired): `app.accessFromCode`. */
  accessFromCode: (code: string) => Promise<Access | null>;
  repo: Repository;
  /** "Used now" for the idle expiry (`app.markDemoUsed`, throttled): every message after the code counts. */
  markUsed?: (personId: string) => Promise<void>;
  /** Default `AUTH_TIMEOUT_MS`. */
  timeoutMs?: number;
}

function parseAuth(data: RawData, isBinary: boolean): AuthMessage | undefined {
  if (isBinary) return undefined;
  try {
    const parsed = authSchema.safeParse(JSON.parse(data.toString()));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

const byteLength = (data: RawData) => (Array.isArray(data) ? data.reduce((n, b) => n + b.length, 0) : data instanceof ArrayBuffer ? data.byteLength : data.length);

/**
 * Reads the socket's first message as the access code; nothing else is read before it. A wrong or retired code,
 * anything else first, or no code within 5 s closes the socket with 4401. Messages that arrive while the code is
 * checked wait, in order, and reach `onMessage` once it passed; after that every message goes straight there.
 * `onAuthed` may refuse the rest (the wristband checks its device_id): it closes the socket itself and returns false.
 */
export function authenticateFirst(
  socket: WebSocket,
  auth: LiveAuth,
  kind: LiveKind,
  o: {
    onAuthed?: (access: Access, message: AuthMessage) => Promise<boolean> | boolean;
    onMessage: (data: RawData, isBinary: boolean) => void;
  },
): void {
  let state: "waiting" | "checking" | "open" | "refused" = "waiting";
  let pending: Array<[RawData, boolean]> = [];
  let pendingBytes = 0;
  let personId: string | undefined;
  /** A message on an open socket is use of the demo (the code itself already counted when it was checked). */
  const deliver = (data: RawData, isBinary: boolean) => {
    if (personId) auth.markUsed?.(personId).catch(() => undefined);
    o.onMessage(data, isBinary);
  };

  const stop = () => {
    state = "refused";
    pending = [];
    clearTimeout(timer);
  };
  const refuse = (code = WS_UNAUTHORIZED) => {
    stop();
    if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) socket.close(code, "unauthorized");
  };
  const timer = setTimeout(() => {
    if (state === "waiting" || state === "checking") refuse();
  }, auth.timeoutMs ?? AUTH_TIMEOUT_MS);
  socket.once("close", stop);

  async function check(message: AuthMessage): Promise<void> {
    const access = await auth.accessFromCode(message.access);
    if (state !== "checking") return; // timed out or closed meanwhile
    if (!access || socket.readyState !== socket.OPEN || !auth.sockets.add(access.personId, kind, socket)) return refuse();
    if (o.onAuthed && !(await o.onAuthed(access, message))) return stop();
    if (state !== "checking") return;
    clearTimeout(timer);
    state = "open";
    personId = access.personId;
    const waiting = pending;
    pending = [];
    for (const [data, isBinary] of waiting) deliver(data, isBinary);
  }

  socket.on("message", (data, isBinary) => {
    if (state === "open") return deliver(data, isBinary);
    if (state === "refused") return;
    if (state === "checking") {
      pendingBytes += byteLength(data);
      if (pendingBytes > MAX_PENDING_BYTES) return refuse(WS_POLICY);
      pending.push([data, isBinary]);
      return;
    }
    state = "checking";
    const message = parseAuth(data, isBinary);
    if (!message) return refuse();
    check(message).catch(() => refuse());
  });
}
