import mongoose from "mongoose";
import { InMemoryRepository } from "./memory.js";
import { MongoRepository } from "./mongo/repository.js";
import type { Repository } from "./repository.js";

export interface RepositoryHandle {
  repo: Repository;
  /** "mongodb" when a URI was given, otherwise "memory". */
  kind: "mongodb" | "memory";
  close: () => Promise<void>;
}

/** MongoDB when `mongoUri` is set, otherwise the in-memory twin (data is lost on restart). */
export async function createRepository(mongoUri?: string): Promise<RepositoryHandle> {
  if (!mongoUri) {
    return { repo: new InMemoryRepository(), kind: "memory", close: async () => {} };
  }
  await mongoose.connect(mongoUri, { ignoreUndefined: true });
  // Build the unique dedupe indexes before the server serves requests.
  await mongoose.syncIndexes();
  return {
    repo: new MongoRepository(),
    kind: "mongodb",
    close: async () => {
      await mongoose.disconnect();
    },
  };
}
