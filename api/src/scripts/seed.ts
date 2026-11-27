// Loads the demo data into the configured database: `pnpm --filter @nolie/api seed`.
import { loadConfig } from "../config.js";
import { createRepository } from "../db/factory.js";
import { seedDemoData } from "../db/seed.js";

const config = loadConfig();
const { repo, kind, close } = await createRepository(config.MONGODB_URI);
await seedDemoData(repo, {
  maria: config.DEMO_PHONE_MARIA,
  pedro: config.DEMO_PHONE_PEDRO,
  ana: config.DEMO_PHONE_ANA,
}, { address: config.SEED_ADDRESS === "1" });
console.log(`Demo data loaded (${kind}).`);
await close();
