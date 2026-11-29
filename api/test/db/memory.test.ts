import { InMemoryRepository } from "../../src/db/memory.js";
import { repositoryContract } from "./repository.contract.js";

repositoryContract("in-memory", async () => ({ repo: new InMemoryRepository() }));

import { describe, expect, it } from "vitest";
import { WhatsAppInboundModel } from "../../src/db/mongo/models.js";

describe("last inbound WhatsApp times stay bounded", () => {
  it("in memory: a write drops the entries older than 48 h", async () => {
    const repo = new InMemoryRepository();
    const t0 = new Date("2026-11-19T12:00:00.000Z");
    await repo.recordWhatsAppInbound("551111110001", t0);
    await repo.recordWhatsAppInbound("551111110002", new Date(t0.getTime() + 47 * 3_600_000));
    expect(await repo.lastWhatsAppInbound("551111110001")).toEqual(t0);
    await repo.recordWhatsAppInbound("551111110003", new Date(t0.getTime() + 49 * 3_600_000));
    expect(await repo.lastWhatsAppInbound("551111110001")).toBeUndefined();
    expect(await repo.lastWhatsAppInbound("551111110002")).toBeDefined();
  });

  it("in MongoDB: a TTL index of 48 h on last_at", () => {
    expect(WhatsAppInboundModel.schema.indexes()).toContainEqual([{ last_at: 1 }, expect.objectContaining({ expireAfterSeconds: 48 * 3600 })]);
  });
});
