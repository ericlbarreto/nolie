import { describe, expect, it, vi } from "vitest";
import { ADDRESS_FETCH_TIMEOUT_MS, answerFailure, canUseLocation, fetchAddress, fillAddress, LOCATE_GUARD_MS, locateAddress, locationErrorMessage, OSM_ATTRIBUTION, positionFailure, type AddressAnswer, type LocateOutcome } from "./geocode";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const API = "https://api.test";
const COORDS = { lat: -23.55, lon: -46.63 };

describe("fetchAddress", () => {
  it("posts the coordinates as JSON, with no access code, and returns address and city", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => json({ address: "Rua Harmonia, 250", city: "São Paulo" }));
    expect(await fetchAddress(API, COORDS, f)).toEqual({ kind: "ok", address: "Rua Harmonia, 250", city: "São Paulo" });
    expect(f).toHaveBeenCalledWith(`${API}/api/onboarding/geocode`, expect.objectContaining({ method: "POST", body: JSON.stringify(COORDS) }));
    const init = f.mock.calls[0]![1]!;
    expect(JSON.stringify(init.headers)).not.toMatch(/authorization/i);
  });

  it("404 is not_found; an answer with neither part is too", async () => {
    expect(await fetchAddress(API, COORDS, async () => json({ error: "not_found" }, 404))).toEqual({ kind: "not_found" });
    expect(await fetchAddress(API, COORDS, async () => json({ address: "", city: "" }))).toEqual({ kind: "not_found" });
  });

  it("429 is busy (busy and too_many read the same)", async () => {
    expect(await fetchAddress(API, COORDS, async () => json({ error: "busy" }, 429))).toEqual({ kind: "busy" });
    expect(await fetchAddress(API, COORDS, async () => json({ error: "too_many" }, 429))).toEqual({ kind: "busy" });
  });

  it("502, 504, 400, a broken body and a network error are errors", async () => {
    for (const status of [400, 502, 504]) expect(await fetchAddress(API, COORDS, async () => json({}, status))).toEqual({ kind: "error" });
    expect(await fetchAddress(API, COORDS, async () => new Response("<html>"))).toEqual({ kind: "error" });
    expect(await fetchAddress(API, COORDS, async () => { throw new TypeError("network"); })).toEqual({ kind: "error" });
  });
});

describe("messages", () => {
  it("permission denied, position unavailable or timed out", () => {
    expect(locationErrorMessage(positionFailure(1))).toBe("Sem permissão para usar a localização. Digite o endereço.");
    for (const code of [2, 3]) expect(locationErrorMessage(positionFailure(code))).toBe("Não consegui achar sua localização. Digite o endereço.");
  });

  it("not found, API timeout and upstream errors read the same; busy has its own", () => {
    expect(locationErrorMessage(answerFailure({ kind: "not_found" }))).toBe("Não achei o endereço deste lugar. Digite o endereço.");
    expect(locationErrorMessage(answerFailure({ kind: "error" }))).toBe("Não achei o endereço deste lugar. Digite o endereço.");
    expect(locationErrorMessage(answerFailure({ kind: "busy" }))).toBe("Muitas buscas agora. Tente de novo em instantes.");
  });
});

describe("canUseLocation", () => {
  it("needs geolocation and a secure context", () => {
    expect(canUseLocation({ geolocation: {}, isSecureContext: true })).toBe(true);
    expect(canUseLocation({ geolocation: undefined, isSecureContext: true })).toBe(false);
    expect(canUseLocation({ geolocation: {}, isSecureContext: false })).toBe(false);
    expect(canUseLocation({ geolocation: {}, isSecureContext: undefined })).toBe(false);
  });
});

describe("fillAddress", () => {
  const form = { name: "Ana", address: "antigo", city: "Recife" };
  it("replaces both fields and keeps the rest", () => {
    expect(fillAddress(form, { address: "Rua A, 1", city: "Olinda" })).toEqual({ name: "Ana", address: "Rua A, 1", city: "Olinda" });
  });
  it("keeps a field the answer left empty", () => {
    expect(fillAddress(form, { address: "", city: "Olinda" })).toEqual({ name: "Ana", address: "antigo", city: "Olinda" });
  });
});

describe("fetchAddress: its own timeout", () => {
  it("passes an abort signal (12 s by default); an aborted call is an error", async () => {
    expect(ADDRESS_FETCH_TIMEOUT_MS).toBe(12_000);
    const f = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException("timed out", "TimeoutError");
    });
    expect(await fetchAddress(API, COORDS, f)).toEqual({ kind: "error" });
    const controller = new AbortController();
    await fetchAddress(API, COORDS, async (_url, init) => { expect(init?.signal).toBe(controller.signal); return json({ address: "Rua A", city: "B" }); }, controller.signal);
  });
});

describe("locateAddress: one tap, under one guard", () => {
  /** A hand-driven clock and browser: nothing answers until the test says so. */
  function harness() {
    let timer: { fn: () => void; ms: number } | null = null;
    let position: { ok: (c: { lat: number; lon: number }) => void; fail: (code: number) => void } | null = null;
    let answer: ((a: AddressAnswer) => void) | null = null;
    const outcomes: LocateOutcome[] = [];
    const cancel = locateAddress({
      getPosition: (ok, fail) => { position = { ok, fail }; },
      fetchAddress: () => new Promise((resolve) => { answer = resolve; }),
      onDone: (o) => outcomes.push(o),
      setTimer: (fn, ms) => { timer = { fn, ms }; return 1; },
      clearTimer: () => { timer = null; },
    });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    return { outcomes, cancel, tick, get timer() { return timer; }, get position() { return position!; }, get answer() { return answer; } };
  }

  it("position, then the API: the address, once, and the guard is cleared", async () => {
    const h = harness();
    expect(h.timer?.ms).toBe(LOCATE_GUARD_MS);
    expect(LOCATE_GUARD_MS).toBe(15_000);
    h.position.ok(COORDS);
    h.answer!({ kind: "ok", address: "Rua Harmonia, 250", city: "São Paulo" });
    await h.tick();
    expect(h.outcomes).toEqual([{ kind: "ok", address: "Rua Harmonia, 250", city: "São Paulo" }]);
    expect(h.timer).toBeNull();
  });

  it("a browser that never answers the position (Firefox \"Agora não\"): the guard ends it with the position message", async () => {
    const h = harness();
    h.timer!.fn();
    expect(h.outcomes).toEqual([{ kind: "failed", failure: "position" }]);
    expect(locationErrorMessage("position")).toBe("Não consegui achar sua localização. Digite o endereço.");
    // A late answer after the guard is ignored, and it never starts the API call.
    h.position.ok(COORDS);
    h.position.fail(1);
    await h.tick();
    expect(h.answer).toBeNull();
    expect(h.outcomes).toHaveLength(1);
  });

  it("an API call that hangs past the guard: the guard wins, the late answer is ignored", async () => {
    const h = harness();
    h.position.ok(COORDS);
    h.timer!.fn();
    h.answer!({ kind: "ok", address: "Rua tarde", city: "X" });
    await h.tick();
    expect(h.outcomes).toEqual([{ kind: "failed", failure: "position" }]);
  });

  it("a denied position and an API failure end it at once with their own failure", async () => {
    const denied = harness();
    denied.position.fail(1);
    expect(denied.outcomes).toEqual([{ kind: "failed", failure: "denied" }]);
    expect(denied.timer).toBeNull();
    const busy = harness();
    busy.position.ok(COORDS);
    busy.answer!({ kind: "busy" });
    await busy.tick();
    expect(busy.outcomes).toEqual([{ kind: "failed", failure: "busy" }]);
  });

  it("cancelled (the screen went away): nothing lands afterwards, the guard is cleared", async () => {
    const h = harness();
    h.position.ok(COORDS);
    h.cancel();
    expect(h.timer).toBeNull();
    h.answer!({ kind: "ok", address: "Rua A", city: "B" });
    await h.tick();
    expect(h.outcomes).toEqual([]);
  });

  it("a getCurrentPosition that throws reads as a position failure", () => {
    const outcomes: LocateOutcome[] = [];
    locateAddress({ getPosition: () => { throw new Error("no"); }, fetchAddress: async () => ({ kind: "error" }), onDone: (o) => outcomes.push(o), setTimer: () => 1, clearTimer: () => undefined });
    expect(outcomes).toEqual([{ kind: "failed", failure: "position" }]);
  });
});

describe("OpenStreetMap attribution", () => {
  it("the line and its link", () => {
    expect(OSM_ATTRIBUTION).toEqual({ label: "Endereço: © OpenStreetMap", href: "https://www.openstreetmap.org/copyright" });
  });
});
