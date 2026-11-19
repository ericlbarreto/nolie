import type { FastifyInstance } from "fastify";
import { deviceEventSchema } from "@nolie/shared";
import type { EventBus } from "../services/bus.js";

/**
 * Wristband connection: JSON events up, commands down (later).
 * Binary frames are reserved for audio and are ignored for now
 * (docs/19-api-design.md). No authentication yet (open question).
 */
export function registerDeviceWs(app: FastifyInstance, bus: EventBus): void {
  app.get("/ws/device", { websocket: true }, (socket) => {
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;

      let json: unknown;
      try {
        json = JSON.parse(data.toString());
      } catch {
        socket.send(JSON.stringify({ type: "error", message: "invalid JSON" }));
        return;
      }

      const parsed = deviceEventSchema.safeParse(json);
      if (!parsed.success) {
        socket.send(JSON.stringify({ type: "error", message: "invalid event" }));
        return;
      }

      bus.publish({
        source: "device",
        received_at: new Date().toISOString(),
        event: parsed.data,
      });
      if (parsed.data.id) {
        socket.send(JSON.stringify({ type: "ack", id: parsed.data.id }));
      }
    });
  });
}
