import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { createRepository } from "../src/db/factory.js";
import { InMemoryRepository } from "../src/db/memory.js";

let app: FastifyInstance;

afterEach(async () => {
  await app.close();
});

describe("repository wiring", () => {
  it("uses the repository it is given", async () => {
    const repo = new InMemoryRepository();
    app = await buildApp({ repository: repo });
    expect(app.repository).toBe(repo);
  });

  it("falls back to an empty in-memory repository", async () => {
    app = await buildApp();
    expect(app.repository).toBeInstanceOf(InMemoryRepository);
  });
});

describe("createRepository", () => {
  it("returns the in-memory repository when there is no MongoDB URI", async () => {
    const handle = await createRepository(undefined);
    expect(handle.kind).toBe("memory");
    expect(handle.repo).toBeInstanceOf(InMemoryRepository);
    await handle.close();
  });
});
