import type { FastifyInstance } from "fastify";
import type { RawData } from "ws";
import { phoneLocationSchema } from "@nolie/shared";
import type { EventBus } from "../services/bus.js";
import { authenticateFirst, type LiveAuth } from "./live-auth.js";

/**
 * Phone connection: location up. The wristband has no GPS, so the phone
 * provides it (docs/19-api-design.md). Mode "0": no authentication.
 * Evaluator mode (`live`): the first message is the access code (ws/live-auth.ts), and the location is tagged
 * with the code's person, so only that evaluator's dashboard gets it.
 */
export function registerPhoneWs(app: FastifyInstance, bus: EventBus, live?: LiveAuth): void {
  app.get("/ws/phone", { websocket: true }, (socket) => {
    let personId: string | undefined;

    const onMessage = (data: RawData, isBinary: boolean) => {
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

      bus.publish(
        {
          source: "phone",
          received_at: new Date().toISOString(),
          event: parsed.data,
        },
        personId ? { personId } : undefined,
      );
    };

    if (!live) socket.on("message", onMessage);
    else authenticateFirst(socket, live, "phone", { onAuthed: (access) => ((personId = access.personId), true), onMessage });
  });
}
