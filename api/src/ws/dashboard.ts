import type { FastifyInstance } from "fastify";
import type { EventBus } from "../services/bus.js";

/** Family dashboard connection: live messages down. No authentication yet. */
export function registerDashboardWs(app: FastifyInstance, bus: EventBus): void {
  app.get("/ws/dashboard", { websocket: true }, (socket) => {
    const unsubscribe = bus.subscribe((message) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(message));
      }
    });
    socket.on("close", unsubscribe);
  });
}
