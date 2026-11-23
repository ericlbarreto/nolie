import { randomBytes } from "node:crypto";
import Fastify from "fastify";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { vi } from "vitest";
import { registerVoiceRoutes, type VoiceRoutesOptions } from "../../src/voice/routes.js";
import { seedDemo, Store } from "../../src/voice/store.js";

// Real mongod processes start slowly on a busy machine, and these tests use a real database on purpose.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 180_000 });

type Document = mongoose.mongo.Document;

/** Like the incident tests: the MongoDB-backed tests run only when asked (MONGO_MEMORY=1 downloads a temporary mongod). */
export const RUN = process.env.MONGO_MEMORY === "1";
export const suite: typeof import("vitest").describe = (RUN ? (await import("vitest")).describe : (await import("vitest")).describe.skip) as never;

/** The routes of the module on a plain Fastify, the way the API mounts them (under `/api/voice`). */
export function buildVoiceApp(o: VoiceRoutesOptions) {
  const app = Fastify({ logger: false });
  const { deps, pipeline } = registerVoiceRoutes(app, o);
  return { app, deps, pipeline };
}

/** One mongod per test file; every test gets a new database (isolated). */
export function useMongo() {
  let m: MongoMemoryServer | undefined;
  const stores: Store[] = [];
  return {
    async start() { if (RUN) m = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); },
    uri: () => m!.getUri(),
    async fresh(seed = true): Promise<Store> {
      const s = await Store.connect(m!.getUri(), "t_" + randomBytes(4).toString("hex"));
      stores.push(s);
      if (seed) await seedDemo(s);
      return s;
    },
    /** Another connection to the SAME database: simulates the API and a worker as separate processes. */
    async second(of: Store): Promise<Store> {
      const s = await Store.connect(m!.getUri(), of.db.databaseName);
      stores.push(s);
      return s;
    },
    async stop() { await Promise.all(stores.map((s) => s.close())); await m?.stop(); },
  };
}

const mapDoc = (d: Document | null) => (d ? { id: d._id as string, ...Object.fromEntries(Object.entries(d).filter(([k]) => k !== "_id")) } as Record<string, any> : null);
export const one = async (s: Store, name: string, filter: Document = {}) => mapDoc(await s.db.collection("voice_" + name).findOne(filter));
export const all = async (s: Store, name: string, filter: Document = {}, sort: Document = { seq: 1 }) => (await s.db.collection("voice_" + name).find(filter).sort(sort).toArray()).map((d) => mapDoc(d)!);

/** Waits until the actions finish (the HTTP routes answer at once and the worker runs them later). */
export async function settle(s: Store, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await s.count("actions", { status: { $in: ["pending", "running"] }, execute_at: { $ne: null } })) === 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}
