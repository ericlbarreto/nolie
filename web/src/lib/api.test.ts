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
