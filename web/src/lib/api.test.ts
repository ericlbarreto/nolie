import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
