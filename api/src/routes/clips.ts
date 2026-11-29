import type { FastifyInstance, FastifyRequest } from "fastify";
import { clipSeconds, pcmToWav, type Clip, type ClipStore } from "../services/clips.js";

/**
 * Playback of a recorded clip for the alert screen ("Triagem": the player and its length).
 * Open in the default mode. In evaluator mode the access guard (routes/access.ts) lets only the owner of the
 * recording wristband through (by its code, or by the signed link of the incident view), and the clip served is
 * the one of that person's wristband.
 */
export function registerClipRoutes(app: FastifyInstance, store: ClipStore): void {
  const clipOf = async (request: FastifyRequest<{ Params: { clipId: string } }>): Promise<Clip | undefined> => {
    const { clipId } = request.params;
    if (!request.access) return store.get(clipId);
    for (const device of await app.repository.listDevicesByPerson(request.access.personId)) {
      const clip = store.get(clipId, device.device_id);
      if (clip) return clip;
    }
    return undefined;
  };

  app.get<{ Params: { clipId: string } }>("/api/clips/:clipId", async (request, reply) => {
    const clip = await clipOf(request);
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
    const clip = await clipOf(request);
    if (!clip) return reply.code(404).send({ error: "unknown clip" });
    return reply.type("audio/wav").send(pcmToWav(clip));
  });
}
