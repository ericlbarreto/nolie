import { z } from "zod";
import { loadVoiceConfig, type VoiceConfig } from "./voice/config.js";

/** An empty value (`NAME=` in an env file) counts as not set. */
const emptyAsUnset = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === "" ? undefined : v), schema);

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  /** Origin of the dashboard, for CORS. */
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  /** Optional demo secret for the location routes (at least 8 characters). */
  LOCATION_TOKEN: emptyAsUnset(z.string().min(8).optional()),
  /** Shared secret for the incident routes (at least 8 characters). Empty = open, for local development only. */
  DEMO_TOKEN: emptyAsUnset(z.string().min(8).optional()),
  /** Registers the development-only routes (simulate a caregiver reply). Use "1" to turn on. */
  DEV_ENDPOINTS: z.enum(["0", "1"]).default("0"),
  /** Multiplies every escalation wait: 0.05 makes 120 s last 6 s. For rehearsals. */
  ESCALATION_TIME_SCALE: z.coerce.number().positive().default(1),
  /** MongoDB connection string. Empty = the in-memory repository (data is lost on restart). */
  MONGODB_URI: emptyAsUnset(z.string().min(1).optional()),
  /** Public address of this server (https://..., no trailing slash). Twilio and Meta call it back. */
  PUBLIC_BASE_URL: emptyAsUnset(z.string().url().optional()),
  /** Public address of the web app (https, no trailing slash). The fall WhatsApp links to `<it>/alerta/<id>`. Unset = no link. */
  WEB_PUBLIC_URL: emptyAsUnset(
    z.string().url().refine((u) => u.startsWith("https://"), "WEB_PUBLIC_URL must be https").transform((u) => u.replace(/\/+$/, "")).optional(),
  ),
  /** Twilio account for the real phone call. All three, or the call stays simulated. */
  TWILIO_ACCOUNT_SID: emptyAsUnset(z.string().min(1).optional()),
  TWILIO_AUTH_TOKEN: emptyAsUnset(z.string().min(1).optional()),
  /** The Twilio number the call comes from, in international format. */
  TWILIO_FROM: emptyAsUnset(z.string().min(1).optional()),
  /** "off" keeps the phone call step in every alert (the screens still show "Ligando para ...") but never dials through Twilio, to save the account's call quota. */
  TWILIO_CALLS: z.enum(["on", "off"]).default("on"),
  /** "1" accepts Twilio call webhooks that arrive WITHOUT a signature. Trial accounts fetch the call script through a proxy that does not sign. Never in production. */
  TWILIO_ALLOW_UNSIGNED: z.enum(["0", "1"]).default("0"),
  /** WhatsApp sender in Twilio (the sandbox number, for a demo). With the Twilio settings above, the alert goes by WhatsApp. */
  TWILIO_WHATSAPP_FROM: emptyAsUnset(z.string().min(1).optional()),
  /** Numbers (international, comma separated) that the active listening messages may really be sent to by WhatsApp. Empty = they stay simulated. */
  VOICE_WHATSAPP_ALLOW: emptyAsUnset(z.string().min(1).optional()),
  /** Text put before every active listening WhatsApp message (for example "[TESTE]"). */
  VOICE_WHATSAPP_PREFIX: emptyAsUnset(z.string().max(20).optional()),
  /** WhatsApp Cloud API. Token and phone number id, or the message stays simulated. */
  WHATSAPP_ACCESS_TOKEN: emptyAsUnset(z.string().min(1).optional()),
  WHATSAPP_PHONE_NUMBER_ID: emptyAsUnset(z.string().min(1).optional()),
  /** Needed for the webhook that reports delivered and read. */
  WHATSAPP_APP_SECRET: emptyAsUnset(z.string().min(1).optional()),
  WHATSAPP_VERIFY_TOKEN: emptyAsUnset(z.string().min(8).optional()),
  WHATSAPP_API_VERSION: z.string().default("v21.0"),
  /** The family agent on WhatsApp ("1" turns it on) and the numbers it may write to (comma list, E.164). */
  AGENT_WHATSAPP: z.enum(["0", "1"]).default("0"),
  AGENT_WHATSAPP_ALLOW_TO: z.string().default(""),
  /** The proactive agent ("1" turns it on): quiet hours (São Paulo, hour of the day), the daily cap per caregiver and how often it looks. */
  AGENT_PROACTIVE: z.enum(["0", "1"]).default("0"),
  AGENT_QUIET_START: z.coerce.number().int().min(0).max(23).default(22),
  AGENT_QUIET_END: z.coerce.number().int().min(0).max(23).default(7),
  AGENT_MAX_NUDGES_PER_DAY: z.coerce.number().int().min(1).default(3),
  AGENT_PROACTIVE_EVERY_S: z.coerce.number().int().min(1).default(60),
  WHATSAPP_TEMPLATE_FALL: z.string().default("queda_detectada"),
  WHATSAPP_TEMPLATE_SYMPTOM: z.string().default("sintoma_detectado"),
  WHATSAPP_TEMPLATE_WEEKLY: z.string().default("resumo_semanal"),
  /** Secret for the internal notification routes (at least 8 characters). Unset = the routes do not exist. */
  INTERNAL_TOKEN: emptyAsUnset(z.string().min(8).optional()),
  /** Real phone numbers for the demo caregivers, international format. Unset = the fake seed numbers. */
  DEMO_PHONE_MARIA: emptyAsUnset(z.string().optional()),
  DEMO_PHONE_PEDRO: emptyAsUnset(z.string().optional()),
  DEMO_PHONE_ANA: emptyAsUnset(z.string().optional()),
  /** "0" seeds the demo person without a home address (the phone test takes the place from the phone locator). */
  SEED_ADDRESS: z.enum(["0", "1"]).default("1"),
  /** Folder where the 30 s clips are saved (git-ignored). Empty = memory only. */
  CLIPS_DIR: z.string().default("data/clips"),
  /** The active-listening module needs MongoDB. "0" turns it off even with a URI. */
  VOICE_ENABLED: z.enum(["0", "1"]).optional(),
  /** Evaluator mode ("1"): every evaluator signs up and gets an own demo person, opened only by an access code. "0" = today's fixed Seu José. */
  ONBOARDING_REQUIRED: z.enum(["0", "1"]).default("0"),
  /** Nolie's public WhatsApp number (the `wa.me` link). Digits with or without "+"; stored as E.164. Required in evaluator mode. */
  AGENT_WHATSAPP_NUMBER: emptyAsUnset(
    z.string().trim().regex(/^\+?[1-9]\d{9,14}$/, "AGENT_WHATSAPP_NUMBER must be international digits, like +5511912345678").transform((n) => `+${n.replace(/^\+/, "")}`).optional(),
  ),
  /** At most this many active demo persons at once. */
  DEMO_MAX_ACTIVE: z.coerce.number().int().min(1).default(20),
  /** A demo person not used for this many days is removed. */
  DEMO_TTL_DAYS: z.coerce.number().int().min(1).default(14),
  /** CONFIRMED sign-ups per hour over everyone, and sign-up starts per hour per client IP address. */
  SIGNUPS_PER_HOUR: z.coerce.number().int().min(1).default(30),
  SIGNUPS_PER_IP_PER_HOUR: z.coerce.number().int().min(1).default(5),
  /** Sign-up STARTS per hour over everyone (codes shown, confirmed or not). Larger than SIGNUPS_PER_HOUR, which counts confirmed ones. */
  STARTS_PER_HOUR: z.coerce.number().int().min(1).default(300),
  /** Evaluator mode: how many proxies in front of the API append to X-Forwarded-For (the client address is the entry that many from the right). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  /** Secret for removing every demo person at once (at least 16 characters). Unset = no such route. */
  DEMO_ADMIN_TOKEN: emptyAsUnset(z.string().min(16).optional()),
  /** HMAC key of the access and verification codes and of the signed links (at least 32 characters). Required in evaluator mode. */
  ACCESS_SECRET: emptyAsUnset(z.string().min(32).optional()),
});

export type Config = z.infer<typeof envSchema> & {
  /** Settings of the active-listening module (`src/voice`), read from the same environment. */
  voice: VoiceConfig;
  /** True when the module runs: it needs MONGODB_URI and is not turned off with VOICE_ENABLED=0. */
  voiceEnabled: boolean;
};

/** Environment variables are read only here (docs/16-repo-structure.md). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // `NAME=` (as in api/.env.example) counts as not set everywhere, so a sourced example file starts on the defaults.
  env = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const base = envSchema.parse(env);
  return {
    ...base,
    voice: loadVoiceConfig(env, { port: base.PORT, publicBaseUrl: base.PUBLIC_BASE_URL, mongoUri: base.MONGODB_URI }),
    voiceEnabled: !!base.MONGODB_URI && base.VOICE_ENABLED !== "0",
  };
}

/**
 * What stops the server from starting in evaluator mode (ONBOARDING_REQUIRED=1): anything that would let one
 * evaluator reach another one's data, or a missing setting the mode needs. Empty in mode "0".
 */
export function evaluatorModeProblems(config: Config): string[] {
  if (config.ONBOARDING_REQUIRED !== "1") return [];
  const problems: string[] = [];
  if (!config.voiceEnabled) problems.push("the active-listening module must run (set MONGODB_URI and leave VOICE_ENABLED unset or 1)");
  if (!config.ACCESS_SECRET) problems.push("ACCESS_SECRET is not set");
  if (!config.AGENT_WHATSAPP_NUMBER) problems.push("AGENT_WHATSAPP_NUMBER is not set");
  if (config.DEV_ENDPOINTS === "1") problems.push("DEV_ENDPOINTS=1 is not allowed");
  if (config.TWILIO_ALLOW_UNSIGNED === "1") problems.push("TWILIO_ALLOW_UNSIGNED=1 is not allowed");
  if (config.voice.devTools) problems.push("the voice dev tools are on (set DEV_TOOLS=0, or NODE_ENV=production)");
  // The signup is confirmed by a WhatsApp message TO Nolie: the Meta webhook (secret + verify token) must be registered
  // and the agent channel (token + number id) must read it and answer.
  const inbound = [
    config.AGENT_WHATSAPP !== "1" && "AGENT_WHATSAPP=1",
    !config.WHATSAPP_ACCESS_TOKEN && "WHATSAPP_ACCESS_TOKEN",
    !config.WHATSAPP_PHONE_NUMBER_ID && "WHATSAPP_PHONE_NUMBER_ID",
    !config.WHATSAPP_APP_SECRET && "WHATSAPP_APP_SECRET",
    !config.WHATSAPP_VERIFY_TOKEN && "WHATSAPP_VERIFY_TOKEN",
  ].filter((x): x is string => !!x);
  if (inbound.length) problems.push(`WhatsApp inbound is not set up, so no signup can be confirmed (missing: ${inbound.join(", ")})`);
  return problems;
}

/** What evaluator mode starts with but should be told about. Empty in mode "0". */
export function evaluatorModeWarnings(config: Config): string[] {
  if (config.ONBOARDING_REQUIRED !== "1") return [];
  const warnings: string[] = [];
  if (config.voice.sttProvider === "mock") {
    warnings.push("speech recognition is the mock (no DEEPGRAM_API_KEY, ELEVENLABS_API_KEY or OPENAI_API_KEY, or STT_PROVIDER=mock): the phone falls back to the browser's own recognition where it has one, and says nothing where it has none");
  }
  return warnings;
}

/** Throws one error listing every problem of `evaluatorModeProblems`. */
export function assertEvaluatorModeReady(config: Config): void {
  const problems = evaluatorModeProblems(config);
  if (problems.length) throw new Error(`ONBOARDING_REQUIRED=1 refuses to start: ${problems.join("; ")}`);
}
