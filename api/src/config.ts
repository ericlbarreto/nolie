import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  /** Origin of the dashboard, for CORS. */
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
});

export type Config = z.infer<typeof envSchema>;

/** Environment variables are read only here (docs/16-repo-structure.md). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return envSchema.parse(env);
}
