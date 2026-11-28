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
});

export type Config = z.infer<typeof envSchema> & {
  /** Settings of the active-listening module (`src/voice`), read from the same environment. */
  voice: VoiceConfig;
  /** True when the module runs: it needs MONGODB_URI and is not turned off with VOICE_ENABLED=0. */
  voiceEnabled: boolean;
};

/** Environment variables are read only here (docs/16-repo-structure.md). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const base = envSchema.parse(env);
  return {
    ...base,
    voice: loadVoiceConfig(env, { port: base.PORT, publicBaseUrl: base.PUBLIC_BASE_URL, mongoUri: base.MONGODB_URI }),
    voiceEnabled: !!base.MONGODB_URI && base.VOICE_ENABLED !== "0",
  };
}
