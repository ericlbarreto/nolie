import { describe, expect, it, vi } from "vitest";
import { answerFailure, canUseLocation, fetchAddress, fillAddress, locationErrorMessage, positionFailure } from "./geocode";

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
