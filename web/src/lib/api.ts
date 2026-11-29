import { expireSession, getBoot } from "./session";

export { API_URL, resolveApiUrl } from "./api-url";
import { API_URL } from "./api-url";

/**
 * The evaluator's session, as the boot settled it before this module loaded (`main.tsx`). `null` in mode "0"
 * and with fixtures: then every id below is the fixed demo one. Read once: a session change reloads the page.
 */
const SESSION = getBoot().session;
/** The WebSocket address of `path` on the API (`https` becomes `wss`). Call only when `API_URL` is set. The access
 * code never goes in the URL: it is the socket's first message. */
export function wsUrl(path: string): string {
  return `${(API_URL ?? "").replace(/^http/, "ws")}${path}`;
}
/** The wristband this browser stands in for: the evaluator's, or the seeded one. One wristband is active at a time. */
export const DEVICE_ID = SESSION?.deviceId ?? ((import.meta.env.VITE_DEVICE_ID as string | undefined) || "wristband-001");
/** Only needed when the API runs with LOCATION_TOKEN. */
export const LOCATION_TOKEN = (import.meta.env.VITE_LOCATION_TOKEN as string | undefined) || undefined;
/** The person the dashboard shows: the evaluator's Seu José, or the demo person of the API seed. */
export const PERSON_ID = SESSION?.personId ?? ((import.meta.env.VITE_PERSON_ID as string | undefined) || "person_seu_jose");
/** The caregiver who uses the app (the evaluator, or the seeded one): the settings menu edits this one. */
export const CAREGIVER_ID = SESSION?.caregiverId ?? ((import.meta.env.VITE_CAREGIVER_ID as string | undefined) || "cg_maria");
/** The evaluator's access code (evaluator mode only): the bearer of every call and the first message of every socket. */
export const ACCESS_CODE = SESSION?.accessCode;
/** The access code, or `DEMO_TOKEN` when the server runs with it (mode "0"). */
const TOKEN = ACCESS_CODE ?? ((import.meta.env.VITE_API_TOKEN as string | undefined) || undefined);

/** Close code of a socket whose access code the API refused. */
export const WS_UNAUTHORIZED = 4401;

/** A 401 on the evaluator's code means the session died: forget it and leave. Without a session, nothing new. */
function checkAuth(status: number): void {
  if (status === 401 && ACCESS_CODE) expireSession();
}

/** The first message of a socket in evaluator mode; nothing in mode "0". */
function sendAuth(ws: WebSocket): void {
  if (ACCESS_CODE) ws.send(JSON.stringify({ type: "auth", access: ACCESS_CODE }));
}

/** Whether the socket closed because the code was refused: then the page leaves and nothing reconnects. */
function refused(e: { code?: number } | undefined): boolean {
  if (e?.code !== WS_UNAUTHORIZED || !ACCESS_CODE) return false;
  expireSession();
  return true;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  if (!API_URL) throw new ApiError(0, "VITE_API_URL is not set");
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    checkAuth(res.status);
    throw new ApiError(res.status, `${method} ${path} → HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const apiGet = <T,>(path: string) => call<T>("GET", path);
export const apiPost = <T,>(path: string, body: unknown = {}) => call<T>("POST", path, body);
export const apiPut = <T,>(path: string, body: unknown) => call<T>("PUT", path, body);
export const apiDelete = <T,>(path: string) => call<T>("DELETE", path);

/**
 * Listens to `/ws/dashboard` and calls `onVoiceUpdated` whenever the listening module recorded something for
 * the person. Reconnects with a growing wait. Returns a function that closes it.
 */
export function connectLive(onVoiceUpdated: () => void): () => void {
  if (!API_URL) return () => {};
  let ws: WebSocket | undefined;
  let closed = false;
  let wait = 1000;
  const open = () => {
    const sock = new WebSocket(wsUrl("/ws/dashboard"));
    ws = sock;
    ws.onopen = () => { wait = 1000; sendAuth(sock); };
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as { event?: { type?: string; person_id?: string } };
        if (m.event?.type === "voice_updated" && m.event.person_id === PERSON_ID) onVoiceUpdated();
      } catch { /* not a message of ours */ }
    };
    ws.onclose = (e) => { if (refused(e)) closed = true; if (!closed) { setTimeout(open, wait); wait = Math.min(wait * 2, 15_000); } };
  };
  open();
  return () => { closed = true; ws?.close(); };
}

/** An `ApiError` that also carries the server's JSON `error` code (`task_already_done`...), when it sent one. */
export class ApiCodeError extends ApiError {
  constructor(status: number, message: string, public code: string | undefined) {
    super(status, message);
  }
}

async function codedCall<T>(method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  if (!API_URL) throw new ApiCodeError(0, "VITE_API_URL is not set", undefined);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: { ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiCodeError(0, `${method} ${path} → network error`, undefined);
  }
  if (!res.ok) {
    checkAuth(res.status);
    const code = await res.json().then((j: { error?: unknown }) => (typeof j.error === "string" ? j.error : undefined)).catch(() => undefined);
    throw new ApiCodeError(res.status, `${method} ${path} → HTTP ${res.status}`, code);
  }
  // A saved write may answer with an empty or non-JSON body; that is still a success.
  const text = await res.text().catch(() => "");
  try { return JSON.parse(text) as T; } catch { return {} as T; }
}

/** Like `apiPost`, but a failed call rejects with an `ApiCodeError` so the screen can say what went wrong. */
export const apiPostCoded = <T,>(path: string, body: unknown = {}) => codedCall<T>("POST", path, body);
/** Like `apiPut`, with the same `ApiCodeError` rejections. */
export const apiPutCoded = <T,>(path: string, body: unknown) => codedCall<T>("PUT", path, body);
/** Like `apiDelete`, with the same `ApiCodeError` rejections. */
export const apiDeleteCoded = <T,>(path: string) => codedCall<T>("DELETE", path);

/**
 * Listens to `/ws/dashboard` and passes every event to `onMessage` (the Painel reads `incident_updated`,
 * `device_status` and `voice_updated`). Same reconnect as `connectLive`; `onOpen` runs on every (re)open, since
 * the socket sends no snapshot. Returns a function that closes it.
 */
export function connectDashboard(onMessage: (event: { type?: string } & Record<string, unknown>) => void, onOpen?: () => void): () => void {
  if (!API_URL) return () => {};
  let ws: WebSocket | undefined;
  let closed = false;
  let wait = 1000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const open = () => {
    if (closed) return;
    const sock = new WebSocket(wsUrl("/ws/dashboard"));
    ws = sock;
    ws.onopen = () => { wait = 1000; sendAuth(sock); onOpen?.(); };
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as { event?: { type?: string } & Record<string, unknown> };
        if (m.event) onMessage(m.event);
      } catch { /* not a message of ours */ }
    };
    ws.onclose = (e) => { if (refused(e)) closed = true; if (!closed) { timer = setTimeout(open, wait); wait = Math.min(wait * 2, 15_000); } };
  };
  open();
  return () => { closed = true; clearTimeout(timer); ws?.close(); };
}

/** POSTs raw bytes (an audio clip) with bearer like `call()`; failures reject with an `ApiCodeError`. */
export async function apiPostRaw<T>(path: string, body: Blob, contentType: string): Promise<T> {
  if (!API_URL) throw new ApiCodeError(0, "VITE_API_URL is not set", undefined);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}), "content-type": contentType },
      body,
    });
  } catch {
    throw new ApiCodeError(0, `POST ${path} → network error`, undefined);
  }
  if (!res.ok) {
    checkAuth(res.status);
    const code = await res.json().then((j: { error?: unknown }) => (typeof j.error === "string" ? j.error : undefined)).catch(() => undefined);
    throw new ApiCodeError(res.status, `POST ${path} → HTTP ${res.status}`, code);
  }
  const text = await res.text().catch(() => "");
  try { return JSON.parse(text) as T; } catch { return {} as T; }
}

/** The agent's WhatsApp number, digits only (e.g. 5511999990000). Unset hides the "Abrir no WhatsApp" buttons. */
export const AGENT_WHATSAPP = ((import.meta.env.VITE_AGENT_WHATSAPP as string | undefined) ?? "").replace(/\D/g, "") || undefined;

/** A wa.me link to the agent, with an optional first message. */
export function agentWhatsAppLink(text?: string): string | undefined {
  if (!AGENT_WHATSAPP) return undefined;
  return `https://wa.me/${AGENT_WHATSAPP}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
