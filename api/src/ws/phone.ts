import type { FastifyInstance } from "fastify";
import { phoneLocationSchema } from "@nolie/shared";
import type { EventBus } from "../services/bus.js";

/**
 * Phone connection: location up. The wristband has no GPS, so the phone
 * provides it (docs/19-api-design.md). No authentication yet.
 */
export function registerPhoneWs(app: FastifyInstance, bus: EventBus): void {
  app.get("/ws/phone", { websocket: true }, (socket) => {
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;

      let json: unknown;
      try {
        json = JSON.parse(data.toString());
      } catch {
        socket.send(JSON.stringify({ type: "error", message: "invalid JSON" }));
        return;
      }

      const parsed = phoneLocationSchema.safeParse(json);
      if (!parsed.success) {
        socket.send(JSON.stringify({ type: "error", message: "invalid location" }));
        return;
      }

      bus.publish({
        source: "phone",
        received_at: new Date().toISOString(),
        event: parsed.data,
      });
    });
  });
}
