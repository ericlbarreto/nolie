import { describe, expect, it } from "vitest";
import { personLabel, registerPeople, viewer } from "./people";

describe("people registry", () => {
  it("personLabel falls back to the server name", () => {
    expect(personLabel("cg_joao").name).toBe("Alguém");
    expect(personLabel("cg_joao").initial).toBe("?");
    registerPeople([{ id: "cg_joao", name: "João", role: "vizinho" }]);
    expect(personLabel("cg_joao")).toEqual({ id: "cg_joao", name: "João", role: "vizinho", initial: "J" });
  });

  it("keeps the known role when a later registration has none", () => {
    registerPeople([{ id: "cg_x", name: "Xuxa", role: "amiga" }]);
    registerPeople([{ id: "cg_x", name: "Xuxa" }]);
    expect(personLabel("cg_x").role).toBe("amiga");
  });

  it("knows the demo people and views as maria without the API", () => {
    expect(personLabel("pedro").name).toBe("Pedro");
    expect(viewer()).toBe("maria");
  });
});
