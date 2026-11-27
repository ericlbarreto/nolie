import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

/** Loads people.ts with the API explicitly off, so the result does not depend on the developer's local web/.env. */
async function loadWithoutApi() {
  vi.stubEnv("VITE_API_URL", "");
  vi.resetModules();
  return import("./people");
}

describe("people registry", () => {
  it("personLabel falls back to the server name", async () => {
    const { personLabel, registerPeople } = await loadWithoutApi();
    expect(personLabel("cg_joao").name).toBe("Alguém");
    expect(personLabel("cg_joao").initial).toBe("?");
    registerPeople([{ id: "cg_joao", name: "João", role: "vizinho" }]);
    expect(personLabel("cg_joao")).toEqual({ id: "cg_joao", name: "João", role: "vizinho", initial: "J" });
  });

  it("keeps the known role when a later registration has none", async () => {
    const { personLabel, registerPeople } = await loadWithoutApi();
    registerPeople([{ id: "cg_x", name: "Xuxa", role: "amiga" }]);
    registerPeople([{ id: "cg_x", name: "Xuxa" }]);
    expect(personLabel("cg_x").role).toBe("amiga");
  });

  it("knows the demo people and views as maria without the API", async () => {
    const { personLabel, viewer } = await loadWithoutApi();
    expect(personLabel("pedro").name).toBe("Pedro");
    expect(viewer()).toBe("maria");
  });
});
