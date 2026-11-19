import { z } from "zod";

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
  /** Folder where the 30 s clips are saved (git-ignored). Empty = memory only. */
  CLIPS_DIR: z.string().default("data/clips"),
});

export type Config = z.infer<typeof envSchema>;

/** Environment variables are read only here (docs/16-repo-structure.md). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return envSchema.parse(env);
}
