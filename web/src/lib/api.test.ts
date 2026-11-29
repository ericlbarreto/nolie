import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

async function load(fetchImpl: typeof fetch) {
  vi.stubEnv("VITE_API_URL", "http://api.test");
  vi.stubGlobal("fetch", fetchImpl);
  vi.resetModules();
  return import("./api");
}

describe("apiPostCoded", () => {
  it("maps a network failure to status 0", async () => {
    const { apiPostCoded } = await load(() => Promise.reject(new TypeError("fail")));
    await expect(apiPostCoded("/x")).rejects.toMatchObject({ status: 0, code: undefined });
  });
  it("carries the server's error code", async () => {
    const { apiPostCoded } = await load(async () => new Response(JSON.stringify({ error: "task_already_done" }), { status: 409 }));
    await expect(apiPostCoded("/x")).rejects.toMatchObject({ status: 409, code: "task_already_done" });
  });
  it("resolves on a 2xx with an empty or non-JSON body", async () => {
    const a = await load(async () => new Response("", { status: 200 }));
    await expect(a.apiPostCoded("/x")).resolves.toEqual({});
    const b = await load(async () => new Response("ok", { status: 200 }));
    await expect(b.apiPostCoded("/x")).resolves.toEqual({});
  });
});

describe("apiDeleteCoded", () => {
  it("maps a network failure to status 0 and a 404 to its code", async () => {
    const a = await load(() => Promise.reject(new TypeError("fail")));
    await expect(a.apiDeleteCoded("/x")).rejects.toMatchObject({ status: 0 });
    const b = await load(async () => new Response(JSON.stringify({ error: "conversation_not_found" }), { status: 404 }));
    await expect(b.apiDeleteCoded("/x")).rejects.toMatchObject({ status: 404, code: "conversation_not_found" });
  });
});

class FakeWS {
  static all: FakeWS[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  closedByUs = false;
  constructor(public url: string) { FakeWS.all.push(this); }
  close() { this.closedByUs = true; this.onclose?.(); }
}

describe("connectDashboard", () => {
  beforeEach(() => {
    FakeWS.all = [];
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWS);
    vi.stubEnv("VITE_API_URL", "http://localhost:4000");
    vi.resetModules();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("closing during the reconnect wait opens no new socket", async () => {
    const { connectDashboard } = await import("./api");
    const close = connectDashboard(() => {});
    expect(FakeWS.all).toHaveLength(1);
    FakeWS.all[0]!.onclose?.(); // server drops: a reconnect is scheduled
    close(); // unmount during the backoff
    vi.advanceTimersByTime(20_000);
    expect(FakeWS.all).toHaveLength(1);
  });

  it("reconnects when it was not closed", async () => {
    const { connectDashboard } = await import("./api");
    connectDashboard(() => {});
    FakeWS.all[0]!.onclose?.();
    vi.advanceTimersByTime(1000);
    expect(FakeWS.all).toHaveLength(2);
  });
});

describe("resolveApiUrl", () => {
  it("maps same-origin to the page origin, trims a trailing slash, and is undefined when unset", async () => {
    const { resolveApiUrl } = await load(async () => new Response("{}"));
    expect(resolveApiUrl("same-origin", "https://x.trycloudflare.com")).toBe("https://x.trycloudflare.com");
    expect(resolveApiUrl("http://localhost:4000/", undefined)).toBe("http://localhost:4000");
    expect(resolveApiUrl(undefined, "https://x")).toBeUndefined();
    expect(resolveApiUrl("", "https://x")).toBeUndefined();
  });
});

describe("wsUrl", () => {
  it("swaps http for ws and https for wss", async () => {
    vi.stubEnv("VITE_API_URL", "https://x.trycloudflare.com");
    vi.resetModules();
    const a = await import("./api");
    expect(a.wsUrl("/ws/device")).toBe("wss://x.trycloudflare.com/ws/device");
    vi.stubEnv("VITE_API_URL", "http://localhost:4000");
    vi.resetModules();
    const b = await import("./api");
    expect(b.wsUrl("/ws/device")).toBe("ws://localhost:4000/ws/device");
  });
});

describe("device constants", () => {
  it("default the device id and leave the location token unset", async () => {
    vi.stubEnv("VITE_DEVICE_ID", "");
    vi.stubEnv("VITE_LOCATION_TOKEN", "");
    vi.resetModules();
    const m = await import("./api");
    expect(m.DEVICE_ID).toBe("wristband-001");
    expect(m.LOCATION_TOKEN).toBeUndefined();
  });
});

describe("apiPostRaw", () => {
  it("sends the blob with its content type and the bearer token", async () => {
    vi.stubEnv("VITE_API_TOKEN", "tok");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { apiPostRaw } = await load(fetchMock as unknown as typeof fetch);
    const blob = new Blob(["abc"], { type: "audio/webm" });
    await expect(apiPostRaw("/api/voice/v1/x", blob, "audio/webm")).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://api.test/api/voice/v1/x");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(blob);
    expect(init.headers).toMatchObject({ "content-type": "audio/webm", authorization: "Bearer tok" });
  });
  it("rejects with an ApiCodeError carrying the server code", async () => {
    const { apiPostRaw } = await load(async () => new Response(JSON.stringify({ error: "bad_audio" }), { status: 400 }));
    await expect(apiPostRaw("/x", new Blob(["a"]), "audio/webm")).rejects.toMatchObject({ status: 400, code: "bad_audio" });
  });
});

describe("evaluator session", () => {
  class MemoryStorage {
    items = new Map<string, string>();
    getItem(k: string) { return this.items.get(k) ?? null; }
    setItem(k: string, v: string) { this.items.set(k, v); }
    removeItem(k: string) { this.items.delete(k); }
  }
  class AuthWS {
    static all: AuthWS[] = [];
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: ((e: { code: number }) => void) | null = null;
    constructor(public url: string) { AuthWS.all.push(this); }
    send(d: string) { this.sent.push(d); }
    close() { this.onclose?.({ code: 1000 }); }
  }
  const session = { personId: "person_a", caregiverId: "cg_a", deviceId: "dev_a", accessCode: "code-a" };
  let storage: MemoryStorage;
  let replace: ReturnType<typeof vi.fn>;

  /** Loads api.ts as the app does: the boot settles first, then the module reads it. */
  async function loadWith(boot: { required: boolean; session: typeof session | null }, fetchImpl: typeof fetch = async () => new Response("{}")) {
    vi.stubEnv("VITE_API_URL", "http://api.test");
    vi.stubEnv("VITE_API_TOKEN", "demo-token");
    vi.stubGlobal("fetch", fetchImpl);
    vi.resetModules();
    const s = await import("./session");
    s.setBoot({ ...boot, expired: false });
    if (boot.session) s.saveSession(boot.session);
    return import("./api");
  }

  beforeEach(() => {
    AuthWS.all = [];
    storage = new MemoryStorage();
    replace = vi.fn();
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", AuthWS);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("location", { pathname: "/painel", origin: "http://web.test", replace });
  });
  afterEach(() => { vi.useRealTimers(); });

  it("takes the ids and the bearer from the session", async () => {
    const f = vi.fn(async () => new Response("{}"));
    const m = await loadWith({ required: true, session }, f as unknown as typeof fetch);
    expect([m.PERSON_ID, m.CAREGIVER_ID, m.DEVICE_ID, m.ACCESS_CODE]).toEqual(["person_a", "cg_a", "dev_a", "code-a"]);
    await m.apiGet("/x");
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ authorization: "Bearer code-a" });
  });

  it("without a session keeps the demo ids and the demo token, and sends no auth on the socket", async () => {
    const f = vi.fn(async () => new Response("{}"));
    const m = await loadWith({ required: false, session: null }, f as unknown as typeof fetch);
    expect([m.PERSON_ID, m.CAREGIVER_ID, m.DEVICE_ID, m.ACCESS_CODE]).toEqual(["person_seu_jose", "cg_maria", "wristband-001", undefined]);
    await m.apiGet("/x");
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ authorization: "Bearer demo-token" });
    m.connectDashboard(() => {});
    AuthWS.all[0]!.onopen?.();
    expect(AuthWS.all[0]!.sent).toEqual([]);
  });

  it("a 401 without a session is a plain error, as today", async () => {
    const m = await loadWith({ required: false, session: null }, async () => new Response("{}", { status: 401 }));
    await expect(m.apiGet("/x")).rejects.toMatchObject({ status: 401 });
    expect(replace).not.toHaveBeenCalled();
  });

  it("a 401 with a session forgets it and goes to /comecar", async () => {
    const m = await loadWith({ required: true, session }, async () => new Response("{}", { status: 401 }));
    await expect(m.apiGet("/x")).rejects.toMatchObject({ status: 401 });
    expect(replace).toHaveBeenCalledWith("/comecar?motivo=expirou");
    expect(storage.getItem("nolie-session-v1")).toBeNull();
  });

  it("a 401 on a coded or raw call does the same", async () => {
    const a = await loadWith({ required: true, session }, async () => new Response("{}", { status: 401 }));
    await expect(a.apiPostCoded("/x")).rejects.toMatchObject({ status: 401 });
    expect(replace).toHaveBeenCalledTimes(1);
    const b = await loadWith({ required: true, session }, async () => new Response("{}", { status: 401 }));
    await expect(b.apiPostRaw("/x", new Blob(["a"]), "audio/webm")).rejects.toMatchObject({ status: 401 });
    expect(replace).toHaveBeenCalledTimes(2);
  });

  it("the dashboard socket sends the code first and stops on 4401", async () => {
    const m = await loadWith({ required: true, session });
    const opened = vi.fn();
    m.connectDashboard(() => {}, opened);
    const ws = AuthWS.all[0]!;
    expect(ws.url).toBe("ws://api.test/ws/dashboard");
    ws.onopen?.();
    expect(ws.sent.map((d) => JSON.parse(d))).toEqual([{ type: "auth", access: "code-a" }]);
    expect(opened).toHaveBeenCalled();
    ws.onclose?.({ code: 4401 });
    vi.advanceTimersByTime(30_000);
    expect(AuthWS.all).toHaveLength(1);
    expect(replace).toHaveBeenCalledWith("/comecar?motivo=expirou");
  });

  it("connectLive sends the code first and stops on 4401", async () => {
    const m = await loadWith({ required: true, session });
    m.connectLive(() => {});
    const ws = AuthWS.all[0]!;
    ws.onopen?.();
    expect(ws.sent.map((d) => JSON.parse(d))).toEqual([{ type: "auth", access: "code-a" }]);
    ws.onclose?.({ code: 4401 });
    vi.advanceTimersByTime(30_000);
    expect(AuthWS.all).toHaveLength(1);
    expect(replace).toHaveBeenCalledWith("/comecar?motivo=expirou");
  });

  it("another close code still reconnects", async () => {
    const m = await loadWith({ required: true, session });
    m.connectDashboard(() => {});
    AuthWS.all[0]!.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(1000);
    expect(AuthWS.all).toHaveLength(2);
    expect(replace).not.toHaveBeenCalled();
  });
});
