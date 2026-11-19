import { InMemoryRepository } from "../../src/db/memory.js";
import { repositoryContract } from "./repository.contract.js";

repositoryContract("in-memory", async () => ({ repo: new InMemoryRepository() }));
