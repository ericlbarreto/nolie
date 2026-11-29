import { describe, expect, it, vi } from "vitest";
import { exchangeCode, leaveSession } from "./access";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const API = "https://api.test";
const CODE = "7K3M9Q2R8T4V6X1Z0A5B3C7D9E";

describe("exchangeCode", () => {
  it("asks /session with the code as bearer and keeps that code in the session", async () => {
    const f = vi.fn(async () => json({ person_id: "person_a", caregiver_id: "cg_a", device_id: "dev_a" }));
    const out = await exchangeCode(API, CODE, f);
    expect(out).toEqual({ kind: "ok", session: { personId: "person_a", caregiverId: "cg_a", deviceId: "dev_a", accessCode: CODE } });
    expect(f).toHaveBeenCalledWith(`${API}/api/onboarding/session`, expect.objectContaining({ method: "POST", headers: expect.objectContaining({ authorization: `Bearer ${CODE}` }) }));
  });

  it("a refused code (401, 403, 404) is refused", async () => {
    for (const status of [401, 403, 404]) {
      expect(await exchangeCode(API, CODE, async () => json({ error: "unauthorized" }, status))).toEqual({ kind: "refused" });
    }
  });

  it("a network error, a 5xx or a broken body can be tried again", async () => {
    expect(await exchangeCode(API, CODE, async () => { throw new TypeError("network"); })).toEqual({ kind: "error" });
    expect(await exchangeCode(API, CODE, async () => json({}, 503))).toEqual({ kind: "error" });
    expect(await exchangeCode(API, CODE, async () => json({ person_id: "p" }))).toEqual({ kind: "error" });
  });
});

describe("leaveSession", () => {
  it("posts /leave with the code as bearer", async () => {
    const f = vi.fn(async () => json({ ok: true }));
    expect(await leaveSession(API, CODE, f)).toBe("left");
    expect(f).toHaveBeenCalledWith(`${API}/api/onboarding/leave`, expect.objectContaining({ method: "POST", headers: expect.objectContaining({ authorization: `Bearer ${CODE}` }) }));
  });

  it("202 (the code stopped working, the server finishes the erase by itself) has left too", async () => {
    expect(await leaveSession(API, CODE, async () => json({ status: "erasing" }, 202))).toBe("left");
  });

  it("a code the API no longer knows has already left", async () => {
    expect(await leaveSession(API, CODE, async () => json({ error: "unauthorized" }, 401))).toBe("left");
  });

  it("anything else did not leave: the session stays", async () => {
    expect(await leaveSession(API, CODE, async () => json({}, 500))).toBe("error");
    expect(await leaveSession(API, CODE, async () => { throw new TypeError("network"); })).toBe("error");
  });

  it("without an API there is nothing to tell: just forget the browser's session", async () => {
    const f = vi.fn();
    expect(await leaveSession(undefined, CODE, f)).toBe("left");
    expect(f).not.toHaveBeenCalled();
  });
});
