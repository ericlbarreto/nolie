import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import type { GoogleCalendar } from "../../src/voice/google.js";
import { demoPharmacies, demoPrices, type Notifier } from "../../src/voice/providers.js";
import { RUN } from "./harness.js";

/**
 * The whole API (incident side and voice module) on a fresh database, for tests that go through the real routes.
 * Call `useApiMongo()` once at the top of the test file: it starts one mongod for the file.
 */
let mongod: MongoMemoryServer | undefined;

export function useApiMongo(): void {
  beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
  afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });
}

/** A URI to a new, empty database of this file's mongod. */
export const mongoUri = (dbName: string) => mongod!.getUri(dbName);

const PERSON = DEMO_PERSON_ID;

export async function boot(extra: { demoToken?: string; env?: Record<string, string>; google?: GoogleCalendar } = {}) {
  await mongoose.disconnect();
  await mongoose.connect(mongoUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository);
  let clock = new Date("2026-11-15T17:00:00Z"); // Sunday 14:00 in São Paulo
  const sent: Array<{ to: string; text: string }> = [];
  const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true, id: "t" }; } };
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10", ...(extra.env ?? {}) } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, demoToken: extra.demoToken, webOrigin: "http://localhost:5173",
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { notifier, prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined, ...(extra.google ? { google: extra.google } : {}) } },
  });
  const voice = app.voice!;
  const say = async (text: string) => (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", headers: extra.demoToken ? { authorization: `Bearer ${extra.demoToken}` } : {}, payload: { elder_id: PERSON, text } })).json();
  const get = async (url: string) => (await app.inject({ method: "GET", url })).json();
  return { app, voice, sent, say, get, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); }, repository };
}
