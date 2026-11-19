import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createRepository } from "./db/factory.js";
import { seedDemoData } from "./db/seed.js";

const config = loadConfig();
const { repo, kind, close: closeRepository } = await createRepository(config.MONGODB_URI);
await seedDemoData(repo);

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
});
app.log.info(`storage: ${kind}`);
if (!config.DEMO_TOKEN) app.log.warn("DEMO_TOKEN is not set: incident routes are open");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(closeRepository).then(() => process.exit(0));
  });
}

await app.listen({ port: config.PORT, host: config.HOST });
