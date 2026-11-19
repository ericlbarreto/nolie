import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { InMemoryRepository } from "./db/memory.js";
import type { Repository } from "./db/repository.js";
import { EventBus } from "./services/bus.js";
import { LocationStore } from "./services/locations.js";
import { ClipStore } from "./services/clips.js";
import { registerLocationRoutes } from "./routes/location.js";
import { registerClipRoutes } from "./routes/clips.js";
import { registerDeviceWs } from "./ws/device.js";
import { registerDashboardWs } from "./ws/dashboard.js";
import { registerPhoneWs } from "./ws/phone.js";

declare module "fastify" {
  interface FastifyInstance {
    repository: Repository;
  }
}

export interface AppOptions {
  webOrigin?: string;
  logger?: boolean;
  /** Storage for incidents and the rest. Defaults to an empty in-memory repository. */
  repository?: Repository;
  /** If set, the location routes require `Authorization: Bearer <token>`. */
  locationToken?: string;
  /** Folder to save audio clips in. Leave out to keep them in memory only. */
  clipsDir?: string;
}

/** Builds the server without starting it (tests start it on a free port). */
export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });
  const bus = new EventBus();
  app.decorate("repository", options.repository ?? new InMemoryRepository());

  await app.register(cors, { origin: options.webOrigin ?? "http://localhost:3000" });
  // Reject oversized messages (docs/19-api-design.md, security).
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });

  app.get("/health", async () => ({ status: "ok" }));

  const clips = new ClipStore(options.clipsDir || undefined);

  registerDeviceWs(app, bus, clips);
  registerDashboardWs(app, bus);
  registerPhoneWs(app, bus);
  registerLocationRoutes(app, bus, new LocationStore(), options.locationToken);
  registerClipRoutes(app, clips);

  return app;
}
