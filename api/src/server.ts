import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const app = await buildApp({
  webOrigin: config.WEB_ORIGIN,
  logger: true,
  locationToken: config.LOCATION_TOKEN,
  clipsDir: config.CLIPS_DIR,
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

await app.listen({ port: config.PORT, host: config.HOST });
