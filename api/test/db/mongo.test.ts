import { describe } from "vitest";
import mongoose from "mongoose";
import { MongoRepository } from "../../src/db/mongo/repository.js";
import { repositoryContract } from "./repository.contract.js";

// Runs only when a MongoDB is available:
//   MONGODB_URI=mongodb://127.0.0.1:27017/nolie_test   (a real instance; the database is emptied)
//   MONGO_MEMORY=1                                      (downloads a temporary mongod, no setup)
const uri = process.env.MONGODB_URI;
const useMemory = process.env.MONGO_MEMORY === "1";
const enabled = Boolean(uri) || useMemory;

describe.skipIf(!enabled)("MongoDB", () => {
  let stop: (() => Promise<void>) | undefined;

  repositoryContract("mongodb", async () => {
    let connectionUri = uri;
    if (!connectionUri && useMemory) {
      const { MongoMemoryServer } = await import("mongodb-memory-server");
      const server = await MongoMemoryServer.create();
      connectionUri = server.getUri("nolie_test");
      stop = async () => {
        await server.stop();
      };
    }
    await mongoose.connect(connectionUri!, { ignoreUndefined: true });
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
    return {
      repo: new MongoRepository(),
      cleanup: async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
        await stop?.();
        stop = undefined;
      },
    };
  });
});
