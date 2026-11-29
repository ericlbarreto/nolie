import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import type { GoogleCalendar } from "../../src/voice/google.js";
import type { WhatsAppGateway } from "../../src/agent/channels/whatsapp/gateway.js";
import type { InboundMessage } from "../../src/agent/channels/whatsapp/inbound.js";
import { metaSignature } from "../../src/alerts/escalation/providers/signatures.js";
import { demoPharmacies, demoPrices, type Notifier } from "../../src/voice/providers.js";
import type { GeocodeOptions } from "../../src/onboarding/geocode.js";
import type { AdapterRegistry } from "../../src/alerts/escalation/types.js";
import type { WhatsAppClient } from "../../src/alerts/escalation/providers/whatsapp-client.js";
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

/** Evaluator mode settings for `boot` (ONBOARDING_REQUIRED=1). Unset values are the production defaults. */
export interface BootOnboarding { maxActive?: number; perHour?: number; perIpPerHour?: number; startsPerHour?: number; adminToken?: string }

export const BOOT_ACCESS_SECRET = "test-access-secret-0123456789abcdef";
export const BOOT_AGENT_NUMBER = "+5511912345678";
const WA_APP_SECRET = "wa-app-secret";

/** A WhatsApp gateway that records every text instead of calling Meta. */
export function recordingGateway() {
  const texts: Array<{ to: string; text: string }> = [];
  const gateway: WhatsAppGateway = {
    async sendText(to, text) { texts.push({ to, text }); return { ok: true, id: `wamid.out${texts.length}` }; },
    async sendTemplate() { return { ok: true, id: "t" }; },
    async downloadMedia() { return { ok: false, error: "none" }; },
    sent: () => texts.length,
  };
  return { gateway, texts };
}

export async function boot(extra: {
  demoToken?: string; locationToken?: string; env?: Record<string, string>; google?: GoogleCalendar;
  /** Evaluator mode (`true` = the defaults). Turns the WhatsApp channel on as well. */
  onboarding?: BootOnboarding | true;
  /** The agent's WhatsApp channel with a recording gateway and the signed Meta webhook. */
  whatsapp?: boolean;
  /** false = no fixed Seu José (the incident seed). Default true. */
  seedFixed?: boolean;
  /** Folder for the fall clips (default: memory only). */
  clipsDir?: string;
  /** Evaluator mode: the reverse-geocode lookup (a fake fetch). */
  geocode?: GeocodeOptions;
  /** The escalation's channel adapters (default: the simulated ones). */
  adapters?: AdapterRegistry;
  /** The escalation's WhatsApp client: with it (and the webhook) the fall alert's reply buttons are answered. */
  whatsappClient?: WhatsAppClient;
  /** Turns the server log on and sends its lines here. */
  log?: { write(line: string): void };
} = {}) {
  await mongoose.disconnect();
  await mongoose.connect(mongoUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  if (extra.seedFixed !== false) await seedDemoData(repository);
  let clock = new Date("2026-11-15T17:00:00Z"); // Sunday 14:00 in São Paulo
  const sent: Array<{ to: string; text: string }> = [];
  const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true, id: "t" }; } };
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10", ...(extra.env ?? {}) } as NodeJS.ProcessEnv);
  const ob = extra.onboarding === true ? {} : extra.onboarding;
  const wa = extra.whatsapp || ob ? recordingGateway() : undefined;
  const app = await buildApp({
    repository, ...(extra.geocode ? { geocode: extra.geocode } : {}), ...(extra.adapters ? { adapters: extra.adapters } : {}),
    ...(extra.whatsappClient ? { whatsappClient: extra.whatsappClient } : {}), ...(extra.log ? { logger: true, logStream: extra.log } : {}), clock: () => clock, demoToken: extra.demoToken, clipsDir: extra.clipsDir, locationToken: extra.locationToken, webOrigin: "http://localhost:5173",
    ...(wa ? { webhooks: { whatsapp: { appSecret: WA_APP_SECRET, verifyToken: "verify-123" } } } : {}),
    ...(ob ? {
      onboarding: {
        secret: BOOT_ACCESS_SECRET, whatsappNumber: BOOT_AGENT_NUMBER,
        maxActive: ob.maxActive ?? 20, signupsPerHour: ob.perHour ?? 30, signupsPerIpPerHour: ob.perIpPerHour ?? 5,
        startsPerHour: ob.startsPerHour ?? 300, trustProxyHops: 1, ...(ob.adminToken ? { adminToken: ob.adminToken } : {}),
      },
    } : {}),
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { notifier, prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined, ...(extra.google ? { google: extra.google } : {}), ...(wa ? { gateway: wa.gateway } : {}) } },
  });
  const voice = app.voice!;
  const say = async (text: string) => (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", headers: extra.demoToken ? { authorization: `Bearer ${extra.demoToken}` } : {}, payload: { elder_id: PERSON, text } })).json();
  const get = async (url: string) => (await app.inject({ method: "GET", url })).json();
  let n = 0;
  const message = (from: string, text: string): InboundMessage => ({ id: `wamid.in${++n}_${Math.random().toString(16).slice(2, 8)}`, from: from.replace(/\D/g, ""), at: clock.toISOString(), kind: "text", text });
  const whatsapp = wa
    ? {
        /** Every text the gateway was asked to send. */
        texts: wa.texts,
        /** One text from `from` (any spelling), straight to the channel router; resolves once it was handled. */
        inbound: async (from: string, text: string) => { await voice.inbound!([message(from, text)]); },
        /** The same message through the signed Meta webhook (answers 200 at once; the router runs after). */
        deliver: async (from: string, text: string) => {
          const m = message(from, text);
          const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id: m.id, from: m.from, timestamp: String(Math.floor(clock.getTime() / 1000)), type: "text", text: { body: text } }] } }] }] });
          return app.inject({ method: "POST", url: "/api/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature(WA_APP_SECRET, raw) } });
        },
        /** A tap on a reply button (`replyId`, e.g. "fall:<incident>:going") through the signed Meta webhook. */
        tap: async (from: string, replyId: string) => {
          const id = `wamid.in${++n}_${Math.random().toString(16).slice(2, 8)}`;
          const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id, from: from.replace(/\D/g, ""), timestamp: String(Math.floor(clock.getTime() / 1000)), type: "interactive", interactive: { type: "button_reply", button_reply: { id: replyId, title: "x" } } }] } }] }] });
          return app.inject({ method: "POST", url: "/api/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature(WA_APP_SECRET, raw) } });
        },
      }
    : undefined;
  return { app, voice, sent, say, get, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); }, now: () => clock, repository, whatsapp };
}
