import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  /** Origin of the dashboard, for CORS. */
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  /** Optional demo secret for the location routes (at least 8 characters). */
  LOCATION_TOKEN: z.string().min(8).optional(),
  /** Shared secret for the incident routes (at least 8 characters). Empty = open, for local development only. */
  DEMO_TOKEN: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(8).optional()),
  /** MongoDB connection string. Empty = the in-memory repository (data is lost on restart). */
  MONGODB_URI: z.string().min(1).optional(),
  /** Folder where the 30 s clips are saved (git-ignored). Empty = memory only. */
  CLIPS_DIR: z.string().default("data/clips"),
});

export type Config = z.infer<typeof envSchema>;

/** Environment variables are read only here (docs/16-repo-structure.md). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return envSchema.parse(env);
}
