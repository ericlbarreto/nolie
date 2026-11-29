import mongoose from "mongoose";
import { buildApp } from "./app.js";
import { assertEvaluatorModeReady, evaluatorModeWarnings, loadConfig } from "./config.js";
import { createRepository } from "./db/factory.js";
import { seedDemoData } from "./db/seed.js";
import { buildProviders } from "./alerts/escalation/providers/registry.js";
import { metaGateway } from "./agent/channels/whatsapp/gateway.js";
import { Notifier } from "./notifications/notifier.js";
import { metaWhatsAppNotifier } from "./voice/whatsapp-notifier.js";
import { DEMO_PERSON_ID } from "./db/seed.js";
import { WHATSAPP_PER_ELDER_PER_DAY } from "./onboarding/outbound.js";
import { startDemoExpiry } from "./onboarding/expiry.js";

const config = loadConfig();
// Before anything connects or listens: evaluator mode never starts half safe.
assertEvaluatorModeReady(config);
const { repo, kind, close: closeRepository } = await createRepository(config.MONGODB_URI);
await seedDemoData(repo, {
  maria: config.DEMO_PHONE_MARIA,
  pedro: config.DEMO_PHONE_PEDRO,
  ana: config.DEMO_PHONE_ANA,
}, { address: config.SEED_ADDRESS === "1" });
const providers = buildProviders(config, { lastWhatsAppInbound: (key) => repo.lastWhatsAppInbound(key) });
const notifier = providers.whatsapp
  ? new Notifier({
      repo,
      whatsapp: providers.whatsapp,
      templates: { symptom: config.WHATSAPP_TEMPLATE_SYMPTOM, weekly: config.WHATSAPP_TEMPLATE_WEEKLY },
    })
  : undefined;

// Evaluator mode: no fixed allow-lists. Every recipient is checked by the evaluator gate (onboarding/outbound.ts):
// only each Seu José's verified owner, at most 200 WhatsApp messages a day per Seu José. The per-process cap is then
// only a backstop for a bug: the most those daily budgets could allow over one demo period.
const evaluatorMode = config.ONBOARDING_REQUIRED === "1";
const evaluatorMaxSends = config.DEMO_MAX_ACTIVE * WHATSAPP_PER_ELDER_PER_DAY * config.DEMO_TTL_DAYS;

// Real WhatsApp (Meta) for the active listening messages only when the Meta keys are set AND the allowed numbers are listed (evaluator mode: the keys only).
const voiceAllow = config.VOICE_WHATSAPP_ALLOW?.split(",").map((x) => x.trim()).filter(Boolean) ?? [];
const voiceNotifier =
  (voiceAllow.length || evaluatorMode) && config.WHATSAPP_ACCESS_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID
    ? metaWhatsAppNotifier({
        accessToken: config.WHATSAPP_ACCESS_TOKEN, phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID, apiVersion: config.WHATSAPP_API_VERSION,
        allowTo: voiceAllow, prefix: config.VOICE_WHATSAPP_PREFIX, log: (m) => console.log(m),
        ...(evaluatorMode ? { allowAny: true, maxSends: evaluatorMaxSends } : { maxSends: 20 }),
      })
    : undefined;
console.log(!voiceNotifier ? "active listening WhatsApp: simulated"
  : evaluatorMode ? "active listening WhatsApp: REAL (Meta), only to each Seu José's verified owner"
  : `active listening WhatsApp: REAL (Meta), ${voiceAllow.length} allowed number(s), max 20 messages`);

const voiceDb = config.voiceEnabled && kind === "mongodb" ? mongoose.connection.db : undefined;

// The agent on WhatsApp: only with the token, the number id and an allow-list (the Meta test number sends to a few people).
let whatsappGateway: ReturnType<typeof metaGateway> | undefined;
let whatsappWarning: string | undefined;
const whatsappNotes: string[] = [];
let whatsappAllowed = 0;
if (config.AGENT_WHATSAPP === "1") {
  const allowTo = config.AGENT_WHATSAPP_ALLOW_TO.split(",").map((n) => n.trim()).filter(Boolean);
  const missing = !config.WHATSAPP_ACCESS_TOKEN ? "WHATSAPP_ACCESS_TOKEN" : !config.WHATSAPP_PHONE_NUMBER_ID ? "WHATSAPP_PHONE_NUMBER_ID" : !allowTo.length && !evaluatorMode ? "AGENT_WHATSAPP_ALLOW_TO" : undefined;
  if (missing) whatsappWarning = `agent whatsapp: off (AGENT_WHATSAPP=1 but ${missing} is missing)`;
  else {
    whatsappGateway = metaGateway({
      accessToken: config.WHATSAPP_ACCESS_TOKEN!, phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID!,
      apiVersion: config.WHATSAPP_API_VERSION, allowTo, log: (m) => console.log(m),
      ...(evaluatorMode ? { allowAny: true, maxSends: evaluatorMaxSends } : {}),
    });
    whatsappAllowed = allowTo.length;
    const noInbound = !config.WHATSAPP_APP_SECRET ? "WHATSAPP_APP_SECRET" : !config.WHATSAPP_VERIFY_TOKEN ? "WHATSAPP_VERIFY_TOKEN" : undefined;
    if (noInbound) whatsappNotes.push(`agent whatsapp: ${noInbound} is not set, so the WhatsApp webhook is not registered and no inbound WhatsApp message can arrive (outbound sends still work)`);
    if (!voiceDb) whatsappNotes.push("agent whatsapp: the active-listening module is not running (needs MONGODB_URI and VOICE_ENABLED not 0), so the agent channel is inert");
  }
}

const app = await buildApp({
  webOrigin: config.WEB_ORIGIN,
  // Fastify's request log carries method, url and address only, never headers (so no Authorization, no admin token).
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
  whatsappClient: providers.whatsapp,
  whatsappGateway,
  notifier,
  internalToken: config.INTERNAL_TOKEN,
  // assertEvaluatorModeReady already refused a start without the secret or Nolie's number.
  onboarding: config.ONBOARDING_REQUIRED === "1"
    ? {
        secret: config.ACCESS_SECRET!, whatsappNumber: config.AGENT_WHATSAPP_NUMBER!, maxActive: config.DEMO_MAX_ACTIVE,
        signupsPerHour: config.SIGNUPS_PER_HOUR, signupsPerIpPerHour: config.SIGNUPS_PER_IP_PER_HOUR,
        startsPerHour: config.STARTS_PER_HOUR, trustProxyHops: config.TRUST_PROXY_HOPS, demoTtlDays: config.DEMO_TTL_DAYS, adminToken: config.DEMO_ADMIN_TOKEN,
      }
    : undefined,
  voice: voiceDb
    ? { config: config.voice, db: voiceDb, demoPersonId: DEMO_PERSON_ID, seedAddress: config.SEED_ADDRESS === "1", startWorker: true, agent: { proactive: { enabled: config.AGENT_PROACTIVE === "1", quietStartHour: config.AGENT_QUIET_START, quietEndHour: config.AGENT_QUIET_END, maxPerDay: config.AGENT_MAX_NUDGES_PER_DAY, everyS: config.AGENT_PROACTIVE_EVERY_S } }, log: (m) => console.log(m), ...(voiceNotifier ? { overrides: { notifier: voiceNotifier } } : {}) }
    : undefined,
});
app.log.info(`storage: ${kind}`);
if (config.ONBOARDING_REQUIRED === "1") {
  app.log.info(`evaluator mode: on (signup by WhatsApp to ${config.AGENT_WHATSAPP_NUMBER}, at most ${config.DEMO_MAX_ACTIVE} demo persons)`);
  // assertEvaluatorModeReady already refused a start without inbound WhatsApp.
  for (const warning of evaluatorModeWarnings(config)) app.log.warn(`evaluator mode: WARNING ${warning}`);
  if (config.DEMO_ADMIN_TOKEN) app.log.info("admin reset: on");
} else if (config.DEMO_ADMIN_TOKEN) {
  app.log.warn("DEMO_ADMIN_TOKEN is set but evaluator mode is off: the admin reset route is not registered");
}
app.log.info(voiceDb ? "active listening: on (needs the keys of the speech and language providers; see docs/27)" : "active listening: off (set MONGODB_URI to turn it on)");
app.log.info(voiceDb && config.AGENT_PROACTIVE === "1" ? "agent proactive: on" : "agent proactive: off");
if (whatsappGateway) app.log.info(evaluatorMode ? "agent whatsapp: on (only each Seu José's verified owner)" : `agent whatsapp: on (${whatsappAllowed} allowed numbers)`);
else if (whatsappWarning) app.log.warn(whatsappWarning);
for (const note of whatsappNotes) app.log.warn(note);
app.log.info(`real channels: ${providers.real.length ? providers.real.join(", ") : "none (all simulated)"}`);
if (providers.muted.length) app.log.warn(`switched off on purpose: ${providers.muted.join(", ")}`);
if (providers.real.length && !config.DEMO_PHONE_MARIA && !config.DEMO_PHONE_PEDRO) {
  app.log.warn("real channels are on but the demo caregivers still have fake phone numbers (DEMO_PHONE_*)");
}
// In evaluator mode the access guard owns the incident routes, so DEMO_TOKEN does not matter there.
if (!config.DEMO_TOKEN && !evaluatorMode) app.log.warn("DEMO_TOKEN is not set: incident routes are open");

// Evaluator mode: every hour (and once now) a Seu José unused for DEMO_TTL_DAYS is retired, and the recently retired
// ones are erased again (late rows of an analysis in flight, an erase a crash left half done).
if (app.onboarding) {
  const expiry = startDemoExpiry({ onboarding: app.onboarding, repo, ttlDays: config.DEMO_TTL_DAYS, now: () => new Date(), log: (m) => app.log.info(m), warn: (m) => app.log.warn(m) });
  app.addHook("onClose", async () => expiry.stop());
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(closeRepository).then(() => process.exit(0));
  });
}

await app.listen({ port: config.PORT, host: config.HOST });
