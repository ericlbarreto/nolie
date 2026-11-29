import type { FastifyInstance } from "fastify";
import { deviceEventSchema, type LiveMessage } from "@nolie/shared";
import type { EventBus, LiveTag } from "../services/bus.js";
import { authenticateFirst, type LiveAuth } from "./live-auth.js";

/** The live messages that are about one wristband: they belong to whoever owns its `device_id`. */
const DEVICE_TYPES = new Set<string>(["device_status", "clip_ready", ...deviceEventSchema.options.map((o) => o.shape.type.value)]);

/**
 * Family dashboard connection: live messages down.
 * Mode "0": no authentication, every dashboard gets every message.
 * Evaluator mode (`live`): the first message is the access code (ws/live-auth.ts), and a dashboard gets only the
 * messages of its own Seu José. A message whose owner is unknown, or of a type not listed here, reaches nobody.
 */
export function registerDashboardWs(app: FastifyInstance, bus: EventBus, live?: LiveAuth): void {
  if (!live) {
    app.get("/ws/dashboard", { websocket: true }, (socket) => {
      const unsubscribe = bus.subscribe((message) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(message));
        }
      });
      socket.on("close", unsubscribe);
    });
    return;
  }

  const ownerOf = async (message: LiveMessage, tag?: LiveTag): Promise<string | undefined> => {
    const event = message.event;
    if (event.type === "incident_updated") return event.incident.person_id;
    if (event.type === "voice_updated") return event.person_id;
    // The phone's location names no one: its publisher tags it with the code's person.
    if (event.type === "location") return tag?.personId;
    if (DEVICE_TYPES.has(event.type) && "device_id" in event) {
      return tag?.personId ?? (await live.repo.getDevice(event.device_id))?.person_id;
    }
    return undefined; // fail closed
  };

  // One subscription for every dashboard: each message's owner is found once, in arrival order.
  let chain: Promise<void> = Promise.resolve();
  bus.subscribe((message, tag) => {
    if (!live.sockets.any("dashboard")) return;
    chain = chain
      .then(async () => {
        const personId = await ownerOf(message, tag);
        if (!personId) return;
        const text = JSON.stringify(message);
        for (const socket of live.sockets.of(personId, "dashboard")) {
          if (socket.readyState === socket.OPEN) socket.send(text);
        }
      })
      .catch((error) => app.log.warn({ err: error }, "dashboard: live message not delivered"));
  });

  app.get("/ws/dashboard", { websocket: true }, (socket) => {
    // Nothing comes up from a dashboard after the code.
    authenticateFirst(socket, live, "dashboard", { onMessage: () => undefined });
  });
}
