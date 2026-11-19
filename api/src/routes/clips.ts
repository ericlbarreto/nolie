import type { FastifyInstance } from "fastify";
import { clipSeconds, pcmToWav, type ClipStore } from "../services/clips.js";

/**
 * Playback of a recorded clip for the alert screen ("Triagem": the player and
 * its length). No authentication yet: audio is sensitive (docs/10).
 */
export function registerClipRoutes(app: FastifyInstance, store: ClipStore): void {
  app.get<{ Params: { clipId: string } }>("/api/clips/:clipId", async (request, reply) => {
    const clip = store.get(request.params.clipId);
    if (!clip) return reply.code(404).send({ error: "unknown clip" });
    return {
      clip_id: clip.clip_id,
      device_id: clip.device_id,
      incident_ref: clip.incident_ref,
      sample_rate: clip.sample_rate,
      pre_ms: clip.pre_ms,
      post_ms: clip.post_ms,
      seconds: clipSeconds(clip),
      bytes: clip.pcm.length,
      received_at: clip.received_at,
    };
  });

  app.get<{ Params: { clipId: string } }>("/api/clips/:clipId/audio.wav", async (request, reply) => {
    const clip = store.get(request.params.clipId);
    if (!clip) return reply.code(404).send({ error: "unknown clip" });
    return reply.type("audio/wav").send(pcmToWav(clip));
  });
}
