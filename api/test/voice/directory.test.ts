import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "../../src/db/memory.js";
import { repositoryDirectory } from "../../src/voice/directory.js";

const demo = (active: boolean) => ({
  access_hashes: [active ? "h_on" : "h_off"], owner_phone_key: active ? "5581999990001" : "", created_at: new Date(0), last_used_at: new Date(0), active,
});

describe("repositoryDirectory: the home address", () => {
  it("writes only the address, never the whole person (a retirement or a new access hash in between is kept)", async () => {
    const repo = new InMemoryRepository();
    await repo.upsertPerson({ person_id: "demo_a", display_name: "Seu José", demo: demo(true) });
    // Any whole-person write would race `retireDemoPerson` and `addDemoAccessHash`.
    repo.upsertPerson = async () => { throw new Error("updateHomeAddress must not rewrite the person"); };
    const directory = repositoryDirectory(repo);
    expect(await directory.updateHomeAddress!("demo_a", "Rua A, 2, Recife")).toBe(true);
    expect((await repo.getPerson("demo_a"))?.address).toBe("Rua A, 2, Recife");
  });

  it("refuses a retired demo person: it stays retired and without an address", async () => {
    const repo = new InMemoryRepository();
    await repo.upsertPerson({ person_id: "demo_off", display_name: "Seu José", demo: demo(false) });
    expect(await repositoryDirectory(repo).updateHomeAddress!("demo_off", "Rua B, 1, Recife")).toBe(false);
    const person = await repo.getPerson("demo_off");
    expect(person?.address).toBeUndefined();
    expect(person?.demo?.active).toBe(false);
  });
});

describe("repositoryDirectory: a retired demo person", () => {
  it("is unknown to the voice module (a phrase still being transcribed when the evaluator left is not stored)", async () => {
    const repo = new InMemoryRepository();
    await repo.upsertPerson({ person_id: "demo_a", display_name: "Seu José", demo: demo(true) });
    await repo.upsertPerson({ person_id: "demo_off", display_name: "Seu José", demo: demo(false) });
    await repo.upsertPerson({ person_id: "p_plain", display_name: "Plain" });
    const directory = repositoryDirectory(repo);
    expect(await directory.person("demo_a")).toMatchObject({ id: "demo_a", name: "Seu José" });
    expect(await directory.person("p_plain")).toMatchObject({ id: "p_plain", name: "Plain" });
    expect(await directory.person("demo_off")).toBeUndefined();
  });
});
