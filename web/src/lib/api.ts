/**
 * `VITE_API_URL=same-origin` means "the page's own origin" (the phone opens one HTTPS tunnel and Vite proxies
 * `/api` and `/ws` to the API). Otherwise the value without a trailing slash, or `undefined` when unset.
 */
export function resolveApiUrl(raw: string | undefined, origin: string | undefined): string | undefined {
  if (raw === "same-origin") return origin;
  return raw?.replace(/\/$/, "") || undefined;
}

/**
 * The server the screens read from. With `VITE_API_URL` unset the app keeps using its built-in demo data
 * (fixtures), so the web app still works on its own. See `.env.example`.
 */
export const API_URL = resolveApiUrl(import.meta.env.VITE_API_URL as string | undefined, globalThis.location?.origin);
/** The WebSocket address of `path` on the API (`https` becomes `wss`). Call only when `API_URL` is set. */
export function wsUrl(path: string): string {
  return `${(API_URL ?? "").replace(/^http/, "ws")}${path}`;
}
/** The wristband this browser stands in for (the seeded one). One wristband is active at a time. */
export const DEVICE_ID = (import.meta.env.VITE_DEVICE_ID as string | undefined) || "wristband-001";
/** Only needed when the API runs with LOCATION_TOKEN. */
export const LOCATION_TOKEN = (import.meta.env.VITE_LOCATION_TOKEN as string | undefined) || undefined;
/** The person the dashboard shows. The demo person has this id in the API seed. */
export const PERSON_ID = (import.meta.env.VITE_PERSON_ID as string | undefined) || "person_seu_jose";
/** The caregiver who uses the app (there is no login yet): the settings menu edits this one. */
export const CAREGIVER_ID = (import.meta.env.VITE_CAREGIVER_ID as string | undefined) || "cg_maria";
/** Only needed when the server runs with DEMO_TOKEN. */
const TOKEN = (import.meta.env.VITE_API_TOKEN as string | undefined) || undefined;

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
  if (!res.ok) throw new ApiError(res.status, `${method} ${path} → HTTP ${res.status}`);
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
    ws = new WebSocket(wsUrl("/ws/dashboard"));
    ws.onopen = () => { wait = 1000; };
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as { event?: { type?: string; person_id?: string } };
        if (m.event?.type === "voice_updated" && m.event.person_id === PERSON_ID) onVoiceUpdated();
      } catch { /* not a message of ours */ }
    };
    ws.onclose = () => { if (!closed) { setTimeout(open, wait); wait = Math.min(wait * 2, 15_000); } };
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
    ws = new WebSocket(wsUrl("/ws/dashboard"));
    ws.onopen = () => { wait = 1000; onOpen?.(); };
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as { event?: { type?: string } & Record<string, unknown> };
        if (m.event) onMessage(m.event);
      } catch { /* not a message of ours */ }
    };
    ws.onclose = () => { if (!closed) { timer = setTimeout(open, wait); wait = Math.min(wait * 2, 15_000); } };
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
