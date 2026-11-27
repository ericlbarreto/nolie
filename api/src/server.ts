import mongoose from "mongoose";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createRepository } from "./db/factory.js";
import { seedDemoData } from "./db/seed.js";
import { buildProviders } from "./alerts/escalation/providers/registry.js";
import { Notifier } from "./notifications/notifier.js";
import { metaWhatsAppNotifier } from "./voice/whatsapp-notifier.js";
import { DEMO_PERSON_ID } from "./db/seed.js";

const config = loadConfig();
const { repo, kind, close: closeRepository } = await createRepository(config.MONGODB_URI);
await seedDemoData(repo, {
  maria: config.DEMO_PHONE_MARIA,
  pedro: config.DEMO_PHONE_PEDRO,
  ana: config.DEMO_PHONE_ANA,
}, { address: config.SEED_ADDRESS === "1" });
const providers = buildProviders(config);
const notifier = providers.whatsapp
  ? new Notifier({
      repo,
      whatsapp: providers.whatsapp,
      templates: { symptom: config.WHATSAPP_TEMPLATE_SYMPTOM, weekly: config.WHATSAPP_TEMPLATE_WEEKLY },
    })
  : undefined;

// Real WhatsApp (Meta) for the active listening messages only when the Meta keys are set AND the allowed numbers are listed.
const voiceAllow = config.VOICE_WHATSAPP_ALLOW?.split(",").map((x) => x.trim()).filter(Boolean);
const voiceNotifier =
  voiceAllow?.length && config.WHATSAPP_ACCESS_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID
    ? metaWhatsAppNotifier({
        accessToken: config.WHATSAPP_ACCESS_TOKEN, phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID, apiVersion: config.WHATSAPP_API_VERSION,
        allowTo: voiceAllow, prefix: config.VOICE_WHATSAPP_PREFIX, maxSends: 20, log: (m) => console.log(m),
      })
    : undefined;
console.log(voiceNotifier ? `active listening WhatsApp: REAL (Meta), ${voiceAllow!.length} allowed number(s), max 20 messages` : "active listening WhatsApp: simulated");

const voiceDb = config.voiceEnabled && kind === "mongodb" ? mongoose.connection.db : undefined;

const app = await buildApp({
  webOrigin: config.WEB_ORIGIN,
  logger: true,
  locationToken: config.LOCATION_TOKEN,
  demoToken: config.DEMO_TOKEN,
  escalationTimeScale: config.ESCALATION_TIME_SCALE,
  devEndpoints: config.DEV_ENDPOINTS === "1",
  startConductor: true,
  clipsDir: config.CLIPS_DIR,
  repository: repo,
  adapters: providers.adapters,
  webhooks: providers.webhooks,
  notifier,
  internalToken: config.INTERNAL_TOKEN,
  voice: voiceDb
    ? { config: config.voice, db: voiceDb, demoPersonId: DEMO_PERSON_ID, seedAddress: config.SEED_ADDRESS === "1", startWorker: true, log: (m) => console.log(m), ...(voiceNotifier ? { overrides: { notifier: voiceNotifier } } : {}) }
    : undefined,
});
app.log.info(`storage: ${kind}`);
app.log.info(voiceDb ? "active listening: on (needs the keys of the speech and language providers; see docs/27)" : "active listening: off (set MONGODB_URI to turn it on)");
app.log.info(`real channels: ${providers.real.length ? providers.real.join(", ") : "none (all simulated)"}`);
if (providers.real.length && !config.DEMO_PHONE_MARIA && !config.DEMO_PHONE_PEDRO) {
  app.log.warn("real channels are on but the demo caregivers still have fake phone numbers (DEMO_PHONE_*)");
}
if (!config.DEMO_TOKEN) app.log.warn("DEMO_TOKEN is not set: incident routes are open");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(closeRepository).then(() => process.exit(0));
  });
}

await app.listen({ port: config.PORT, host: config.HOST });
