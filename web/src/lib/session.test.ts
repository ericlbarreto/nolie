import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_KEY,
  clearSession,
  expireSession,
  expiredTarget,
  forgetHere,
  loadBoot,
  parseSession,
  readSession,
  saveSession,
  sessionFromApi,
  setLeaving,
  watchSession,
  type Session,
} from "./session";

class MemoryStorage {
  items = new Map<string, string>();
  getItem(k: string) { return this.items.get(k) ?? null; }
  setItem(k: string, v: string) { this.items.set(k, v); }
  removeItem(k: string) { this.items.delete(k); }
}

const s: Session = { personId: "person_a", caregiverId: "cg_a", deviceId: "dev_a", accessCode: "code-a" };

afterEach(() => vi.unstubAllGlobals());

describe("parseSession", () => {
  it("accepts a complete session and rejects anything else", () => {
    expect(parseSession(JSON.stringify(s))).toEqual(s);
    expect(parseSession(null)).toBeNull();
    expect(parseSession("not json")).toBeNull();
    expect(parseSession(JSON.stringify({ ...s, accessCode: "" }))).toBeNull();
    expect(parseSession(JSON.stringify({ ...s, deviceId: 3 }))).toBeNull();
  });
});

describe("the number that confirmed", () => {
  it("is kept with the session when present, and never required", () => {
    const masked = { ...s, confirmedPhoneMasked: "•••7777" };
    expect(parseSession(JSON.stringify(masked))).toEqual(masked);
    expect(parseSession(JSON.stringify({ ...s, confirmedPhoneMasked: 7777 }))).toEqual(s);
    expect(parseSession(JSON.stringify({ ...s, confirmedPhoneMasked: "" }))).toEqual(s);
  });
  it("comes from the signup answer", () => {
    expect(sessionFromApi({ person_id: "p", caregiver_id: "c", device_id: "d", confirmed_phone_masked: "•••7777" }, "k")).toEqual({ personId: "p", caregiverId: "c", deviceId: "d", accessCode: "k", confirmedPhoneMasked: "•••7777" });
  });
});

describe("read, save and clear", () => {
  it("round-trips under nolie-session-v1", () => {
    const st = new MemoryStorage();
    expect(readSession(st)).toBeNull();
    saveSession(s, st);
    expect(st.getItem(SESSION_KEY)).not.toBeNull();
    expect(readSession(st)).toEqual(s);
    clearSession(st);
    expect(readSession(st)).toBeNull();
  });
  it("is null, never a throw, when the browser blocks storage", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(readSession(broken)).toBeNull();
    expect(() => saveSession(s, broken)).not.toThrow();
    expect(() => clearSession(broken)).not.toThrow();
  });
});

describe("sessionFromApi", () => {
  it("maps the server's ids and keeps the code", () => {
    expect(sessionFromApi({ person_id: "p", caregiver_id: "c", device_id: "d" }, "k")).toEqual({ personId: "p", caregiverId: "c", deviceId: "d", accessCode: "k" });
    expect(sessionFromApi({ person_id: "p" }, "k")).toBeNull();
    expect(sessionFromApi(null, "k")).toBeNull();
  });
});

describe("expiredTarget", () => {
  it("sends the platform to /comecar and keeps the wristband on its own page", () => {
    expect(expiredTarget("/painel")).toBe("/comecar?motivo=expirou");
    expect(expiredTarget("/config/cg_a")).toBe("/comecar?motivo=expirou");
    expect(expiredTarget("/pulseira")).toBe("/pulseira");
  });

  it("keeps the wristband's query (a pairing link's ?c=) and drops the platform's", () => {
    expect(expiredTarget("/pulseira", "?c=ABC")).toBe("/pulseira?c=ABC");
    expect(expiredTarget("/painel", "?tab=x")).toBe("/comecar?motivo=expirou");
  });
});

function fakeFetch(routes: Record<string, () => Response | Promise<Response>>) {
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const key = Object.keys(routes).find((k) => String(url).endsWith(k));
    if (!key) throw new TypeError("network");
    return routes[key]!();
  });
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("loadBoot", () => {
  it("without the API it is not required and calls nothing", async () => {
    const f = fakeFetch({});
    const st = new MemoryStorage();
    saveSession(s, st);
    expect(await loadBoot(undefined, f, st)).toEqual({ required: false, session: null, expired: false });
    expect(f).not.toHaveBeenCalled();
  });

  it("not required ignores a saved session without deleting it", async () => {
    const st = new MemoryStorage();
    saveSession(s, st);
    const f = fakeFetch({ "/api/onboarding/config": () => json({ required: false, slots_left: 20, whatsapp_number: null }) });
    expect(await loadBoot("http://api", f, st)).toEqual({ required: false, session: null, expired: false });
    expect(f).toHaveBeenCalledTimes(1);
    expect(readSession(st)).toEqual(s);
  });

  it("required without a saved session asks nothing more", async () => {
    const f = fakeFetch({ "/api/onboarding/config": () => json({ required: true, slots_left: 20, whatsapp_number: "55" }) });
    expect(await loadBoot("http://api", f, new MemoryStorage())).toEqual({ required: true, session: null, expired: false });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("required checks the saved code and takes the server's ids", async () => {
    const st = new MemoryStorage();
    saveSession(s, st);
    const f = fakeFetch({
      "/api/onboarding/config": () => json({ required: true }),
      "/api/onboarding/session": () => json({ person_id: "person_a", caregiver_id: "cg_a2", device_id: "dev_a" }),
    });
    const boot = await loadBoot("http://api", f, st);
    expect(boot).toEqual({ required: true, session: { ...s, caregiverId: "cg_a2" }, expired: false });
    const [url, init] = f.mock.calls[1]!;
    expect(String(url)).toBe("http://api/api/onboarding/session");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({ authorization: "Bearer code-a" });
    expect(readSession(st)).toEqual({ ...s, caregiverId: "cg_a2" });
  });

  it("keeps the number that confirmed when the session check does not repeat it", async () => {
    const st = new MemoryStorage();
    const masked = { ...s, confirmedPhoneMasked: "•••7777" };
    saveSession(masked, st);
    const f = fakeFetch({
      "/api/onboarding/config": () => json({ required: true }),
      "/api/onboarding/session": () => json({ person_id: "person_a", caregiver_id: "cg_a", device_id: "dev_a" }),
    });
    const before = st.getItem(SESSION_KEY);
    expect((await loadBoot("http://api", f, st)).session).toEqual(masked);
    // Unchanged: not rewritten (a rewrite would reload the other tabs).
    expect(st.getItem(SESSION_KEY)).toBe(before);
  });

  it("required with a dead code clears it and marks it expired", async () => {
    const st = new MemoryStorage();
    saveSession(s, st);
    const f = fakeFetch({ "/api/onboarding/config": () => json({ required: true }), "/api/onboarding/session": () => json({ error: "unauthorized" }, 401) });
    expect(await loadBoot("http://api", f, st)).toEqual({ required: true, session: null, expired: true });
    expect(readSession(st)).toBeNull();
  });

  it("required but the check is unreachable keeps the saved session", async () => {
    const st = new MemoryStorage();
    saveSession(s, st);
    const f = fakeFetch({ "/api/onboarding/config": () => json({ required: true }), "/api/onboarding/session": () => json({}, 503) });
    expect(await loadBoot("http://api", f, st)).toEqual({ required: true, session: s, expired: false });
    expect(readSession(st)).toEqual(s);
  });

  it("an unreachable config keeps a saved session (and so the lock) and is open without one", async () => {
    const st = new MemoryStorage();
    expect(await loadBoot("http://api", fakeFetch({}), st)).toEqual({ required: false, session: null, expired: false });
    saveSession(s, st);
    expect(await loadBoot("http://api", fakeFetch({}), st)).toEqual({ required: true, session: s, expired: false });
  });

  it("a failing evaluator-mode API (5xx) keeps a saved session and the lock, like a network error", async () => {
    const st = new MemoryStorage();
    expect(await loadBoot("http://api", fakeFetch({ "/api/onboarding/config": () => json({}, 502) }), st)).toEqual({ required: false, session: null, expired: false });
    saveSession(s, st);
    for (const status of [500, 502, 503]) {
      expect(await loadBoot("http://api", fakeFetch({ "/api/onboarding/config": () => json({}, status) }), st)).toEqual({ required: true, session: s, expired: false });
    }
    expect(readSession(st)).toEqual(s);
  });

  it("an API without the route (404) is not required", async () => {
    const st = new MemoryStorage();
    saveSession(s, st);
    expect(await loadBoot("http://api", fakeFetch({ "/api/onboarding/config": () => json({}, 404) }), st)).toEqual({ required: false, session: null, expired: false });
  });
});

describe("watchSession", () => {
  it("reloads when another tab changes the session, and only then", () => {
    const listeners: ((e: StorageEvent) => void)[] = [];
    const reload = vi.fn();
    const win = { addEventListener: (_: "storage", l: (e: StorageEvent) => void) => listeners.push(l), location: { reload } };
    watchSession(win);
    const fire = (key: string | null, oldValue: string | null, newValue: string | null) => listeners[0]!({ key, oldValue, newValue } as StorageEvent);
    fire("other", null, "x");
    fire(SESSION_KEY, "a", "a");
    expect(reload).not.toHaveBeenCalled();
    fire(SESSION_KEY, null, "a");
    expect(reload).toHaveBeenCalledTimes(1);
    fire(null, null, null); // localStorage.clear() elsewhere
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe("leaving on purpose", () => {
  it("a refusal while Sair is on its way does not show 'expirou'; after a failed Sair it does again", () => {
    const replace = vi.fn();
    vi.stubGlobal("location", { pathname: "/painel", search: "", replace });
    setLeaving(true);
    // The API closes this Seu José's sockets (4401) before it answers the leave.
    expireSession();
    expect(replace).not.toHaveBeenCalled();
    setLeaving(false);
    expireSession();
    expect(replace).toHaveBeenCalledWith("/comecar?motivo=expirou");
  });

  it("'Sair só deste navegador' forgets the session here and opens the signup", () => {
    const st = new MemoryStorage();
    saveSession(s, st);
    const replace = vi.fn();
    forgetHere({ replace }, st);
    expect(readSession(st)).toBeNull();
    expect(replace).toHaveBeenCalledWith("/comecar");
  });
});
