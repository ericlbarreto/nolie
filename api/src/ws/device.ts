import type { FastifyInstance } from "fastify";
import type { RawData } from "ws";
import { deviceMessageSchema, type AudioStart } from "@nolie/shared";
import type { IncidentService } from "../alerts/incident/service.js";
import type { CommandBus } from "../commands/command-bus.js";
import type { TriageService } from "../triage/service.js";
import type { EventBus } from "../services/bus.js";
import { ClipStore, MAX_CLIP_BYTES, clipSeconds } from "../services/clips.js";

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

interface ActiveClip {
  start: AudioStart;
  chunks: Buffer[];
  bytes: number;
}

/**
 * Wristband connection: JSON events and audio clips up, commands down (later).
 * Audio protocol: `audio_start`, binary PCM frames, `audio_end` (docs/24-api-contract-draft.md).
 *
 * Messages are handled one at a time, in arrival order. A wristband event is
 * acknowledged only AFTER the incident logic handled it, so the wristband's outbox keeps
 * resending until it is safely stored (at-least-once; duplicates are ignored by id).
 * No authentication yet (open question).
 */
export function registerDeviceWs(
  app: FastifyInstance,
  bus: EventBus,
  clips: ClipStore,
  incidents: IncidentService,
  commands: CommandBus,
  triage?: TriageService,
): void {
  app.get("/ws/device", { websocket: true }, (socket) => {
    let active: ActiveClip | undefined;
    let chain: Promise<void> = Promise.resolve();

    const send = (message: object) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };

    // The first message that says which wristband this is connects the socket to its commands.
    let detach: (() => void) | undefined;
    let boundDevice: string | undefined;
    const bind = (deviceId: string) => {
      if (boundDevice === deviceId) return;
      detach?.();
      boundDevice = deviceId;
      detach = commands.attach(deviceId, (command) => send(command));
    };

    async function handle(data: RawData, isBinary: boolean): Promise<void> {
      if (isBinary) {
        if (!active) {
          send({ type: "error", message: "audio frame without audio_start" });
          return;
        }
        const chunk = toBuffer(data);
        if (active.bytes + chunk.length > MAX_CLIP_BYTES) {
          active = undefined;
          send({ type: "error", message: "clip too large" });
          return;
        }
        active.chunks.push(chunk);
        active.bytes += chunk.length;
        return;
      }

      let json: unknown;
      try {
        json = JSON.parse(data.toString());
      } catch {
        send({ type: "error", message: "invalid JSON" });
        return;
      }

      const parsed = deviceMessageSchema.safeParse(json);
      if (!parsed.success) {
        send({ type: "error", message: "invalid event" });
        return;
      }
      const message = parsed.data;
      if ("device_id" in message) bind(message.device_id);

      if (message.type === "command_ack") {
        commands.ack(message.device_id, message.id);
        return;
      }

      if (message.type === "audio_start") {
        active = { start: message, chunks: [], bytes: 0 };
        return;
      }

      if (message.type === "audio_end") {
        if (!active || active.start.clip_id !== message.clip_id) {
          send({ type: "error", message: "audio_end without matching audio_start" });
          return;
        }
        const { start, chunks, bytes } = active;
        active = undefined;
        if (bytes !== message.bytes) {
          send({ type: "error", message: `clip incomplete: got ${bytes} of ${message.bytes} bytes` });
          return;
        }
        const clip = clips.save(start, Buffer.concat(chunks));
        bus.publish({
          source: "device",
          received_at: new Date().toISOString(),
          event: {
            type: "clip_ready",
            clip_id: clip.clip_id,
            device_id: clip.device_id,
            incident_ref: clip.incident_ref,
            seconds: clipSeconds(clip),
            bytes: clip.pcm.length,
          },
        });
        const attached = await incidents.attachClip({
          clip_id: clip.clip_id,
          device_id: clip.device_id,
          incident_ref: clip.incident_ref,
          seconds: clipSeconds(clip),
        });
        send({ type: "ack", id: clip.clip_id });
        // Listening to the clip can take long: the wristband already has its ack.
        if (attached) void triage?.onClip(attached.id, clip).catch(() => undefined);
        return;
      }

      // A wristband event: show it live as it is, then let the incident logic handle it.
      bus.publish({ source: "device", received_at: new Date().toISOString(), event: message });
      await incidents.handleDeviceEvent(message);
      if (message.id) send({ type: "ack", id: message.id });
    }

    socket.on("close", () => {
      active = undefined; // an unfinished clip is discarded
      detach?.();
    });

    socket.on("message", (data, isBinary) => {
      chain = chain
        .then(() => handle(data, isBinary))
        .catch((error) => app.log.error({ err: error }, "wristband message failed"));
    });
  });
}
