/**
 * The evaluator's session (evaluator mode, `ONBOARDING_REQUIRED=1` on the API): which Seu José this browser
 * shows and the access code that proves it. `main.tsx` settles it once before the app loads (`loadBoot`), and
 * `lib/api.ts` reads it at module load, so any change of session must be a full page load.
 *
 * With signup not required (mode "0") the session stays `null` and the app uses the fixed demo ids as before.
 */

export const SESSION_KEY = "nolie-session-v1";

export interface Session {
  personId: string;
  caregiverId: string;
  deviceId: string;
  accessCode: string;
  /**
   * The last digits of the WhatsApp that confirmed the signup ("•••7777"), as the signup answer gave them: the
   * "Pronto" screen shows "Confirmado pelo número •••7777. Não é você? Sair". Absent on a session reopened by link.
   */
  confirmedPhoneMasked?: string;
}

/** What the boot settled: whether signup is required, the checked session, and whether a saved one was refused. */
export interface Boot {
  required: boolean;
  session: Session | null;
  expired: boolean;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The browser's storage, or `undefined` where there is none or it is blocked. */
function defaultStorage(): Store | undefined {
  try {
    const s = (globalThis as { localStorage?: Store }).localStorage;
    return s && typeof s.getItem === "function" ? s : undefined;
  } catch {
    return undefined;
  }
}

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  let v: Partial<Record<keyof Session, unknown>>;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || !nonEmpty(v.personId) || !nonEmpty(v.caregiverId) || !nonEmpty(v.deviceId) || !nonEmpty(v.accessCode)) return null;
  const s: Session = { personId: v.personId, caregiverId: v.caregiverId, deviceId: v.deviceId, accessCode: v.accessCode };
  return nonEmpty(v.confirmedPhoneMasked) ? { ...s, confirmedPhoneMasked: v.confirmedPhoneMasked } : s;
}

export function readSession(storage: Store | undefined = defaultStorage()): Session | null {
  try {
    return parseSession(storage?.getItem(SESSION_KEY) ?? null);
  } catch {
    return null;
  }
}

/** Saves the session. The caller then does a full navigation (`location.replace`) so every module rereads it. */
export function saveSession(s: Session, storage: Store | undefined = defaultStorage()): void {
  try {
    storage?.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    /* blocked storage: the session lives only until this page closes */
  }
}

export function clearSession(storage: Store | undefined = defaultStorage()): void {
  try {
    storage?.removeItem(SESSION_KEY);
  } catch {
    /* nothing saved, nothing to clear */
  }
}

/**
 * The ids the API answers (`POST /api/onboarding/session`, signup) as a session, with the code that got them.
 * The signup answer also names the number that confirmed (`confirmed_phone_masked`).
 */
export function sessionFromApi(body: unknown, accessCode: string): Session | null {
  const b = body as { person_id?: unknown; caregiver_id?: unknown; device_id?: unknown; confirmed_phone_masked?: unknown } | null;
  if (!b || !nonEmpty(b.person_id) || !nonEmpty(b.caregiver_id) || !nonEmpty(b.device_id) || !nonEmpty(accessCode)) return null;
  const s: Session = { personId: b.person_id, caregiverId: b.caregiver_id, deviceId: b.device_id, accessCode };
  return nonEmpty(b.confirmed_phone_masked) ? { ...s, confirmedPhoneMasked: b.confirmed_phone_masked } : s;
}

let boot: Boot = { required: false, session: null, expired: false };

/** Set once by `main.tsx` before the app's modules load. */
export function setBoot(b: Boot): void {
  boot = b;
}

export function getBoot(): Boot {
  return boot;
}

const BOOT_TIMEOUT_MS = 8_000;

async function timed(fetchImpl: typeof fetch, url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BOOT_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Settles the session before the router mounts. Without the API (fixtures) nothing is asked. Signup not
 * required → any saved session is ignored (kept, not deleted). Required → the saved code is checked: refused
 * (401/403/404) clears it and marks it expired; an unreachable check keeps it (the API refuses it later anyway).
 * An unreachable or failing config (network, 5xx) keeps a saved session, and with it the lock, so a blip never
 * opens the platform on the demo ids; with nothing saved it falls back to today's behavior. Only a 404 (an API
 * from before signup) means not required.
 */
export async function loadBoot(apiUrl: string | undefined, fetchImpl: typeof fetch, storage: Store | undefined = defaultStorage()): Promise<Boot> {
  if (!apiUrl) return { required: false, session: null, expired: false };
  const saved = readSession(storage);
  // Unknown mode (network error, 5xx): a saved session keeps the lock; nothing saved behaves as today.
  const unknown: Boot = saved ? { required: true, session: saved, expired: false } : { required: false, session: null, expired: false };
  let required: boolean;
  try {
    const res = await timed(fetchImpl, `${apiUrl}/api/onboarding/config`);
    // Only a 404 says "an API from before signup existed": that is mode "0".
    if (res.status === 404) return { required: false, session: null, expired: false };
    if (!res.ok) return unknown;
    required = ((await res.json()) as { required?: unknown }).required === true;
  } catch {
    return unknown;
  }
  if (!required) return { required: false, session: null, expired: false };
  if (!saved) return { required: true, session: null, expired: false };
  try {
    const res = await timed(fetchImpl, `${apiUrl}/api/onboarding/session`, {
      method: "POST",
      headers: { authorization: `Bearer ${saved.accessCode}`, "content-type": "application/json" },
      body: "{}",
    });
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      clearSession(storage);
      return { required: true, session: null, expired: true };
    }
    if (!res.ok) return { required: true, session: saved, expired: false };
    const checked = sessionFromApi(await res.json(), saved.accessCode);
    // The check does not repeat the number that confirmed: keep the one the signup gave. Same key order as
    // `parseSession`, so an unchanged session is never rewritten (a rewrite reloads the other tabs).
    const masked = checked?.confirmedPhoneMasked ?? saved.confirmedPhoneMasked;
    const fresh: Session = checked ? { ...checked, ...(masked ? { confirmedPhoneMasked: masked } : {}) } : saved;
    if (JSON.stringify(fresh) !== JSON.stringify(saved)) saveSession(fresh, storage);
    return { required: true, session: fresh, expired: false };
  } catch {
    return { required: true, session: saved, expired: false };
  }
}

/**
 * Where a dead session sends this page: the wristband keeps its own page (it shows its no-session screen) and its
 * query, so a pairing link's `?c=` still pairs after the old session is gone.
 */
export function expiredTarget(pathname: string, search = ""): string {
  return pathname === "/pulseira" ? `/pulseira${search}` : "/comecar?motivo=expirou";
}

let expiring = false;
let leaving = false;

/**
 * "Sair" is on its way (true). It stays true when the leave fails (the refusal must not read as an expiry); false
 * means "Cancelar" or leaving the screen. The API closes this Seu José's sockets (4401) before it answers
 * the leave, and that refusal must not send the page to "Seu teste terminou ou expirou".
 */
export function setLeaving(on: boolean): void {
  leaving = on;
}

/** The API refused the access code (HTTP 401 or socket close 4401): forget it and leave, once. */
export function expireSession(): void {
  if (expiring || leaving) return;
  expiring = true;
  clearSession();
  const loc = (globalThis as { location?: Location }).location;
  loc?.replace(expiredTarget(loc.pathname, loc.search));
}

/**
 * After "Sair" (or "Sair só deste navegador", when the API cannot be reached): forget the session in this browser and
 * open the signup with a full load (every module rereads the session).
 */
export function forgetHere(loc: Pick<Location, "replace"> | undefined = (globalThis as { location?: Location }).location, storage: Store | undefined = defaultStorage()): void {
  clearSession(storage);
  loc?.replace("/comecar");
}

/** Reloads this tab when another tab saves or clears the session, so both always show the same Seu José. */
export function watchSession(win: { addEventListener(type: "storage", l: (e: StorageEvent) => void): void; location: { reload(): void } } = window): void {
  win.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== SESSION_KEY) return;
    if (e.key !== null && e.oldValue === e.newValue) return;
    win.location.reload();
  });
}
