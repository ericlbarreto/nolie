import { afterEach, describe, expect, it, vi } from "vitest";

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
