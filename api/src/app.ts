import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { EventBus } from "./services/bus.js";
import { registerDeviceWs } from "./ws/device.js";
import { registerDashboardWs } from "./ws/dashboard.js";
import { registerPhoneWs } from "./ws/phone.js";

export interface AppOptions {
  webOrigin?: string;
  logger?: boolean;
}

/** Builds the server without starting it (tests start it on a free port). */
export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });
  const bus = new EventBus();

  await app.register(cors, { origin: options.webOrigin ?? "http://localhost:3000" });
  // Reject oversized messages (docs/19-api-design.md, security).
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });

  app.get("/health", async () => ({ status: "ok" }));

  registerDeviceWs(app, bus);
  registerDashboardWs(app, bus);
  registerPhoneWs(app, bus);

  return app;
}
