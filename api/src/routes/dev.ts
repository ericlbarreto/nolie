import type { FastifyInstance } from "fastify";
import { newCommandSchema } from "@nolie/shared";
import { z } from "zod";
import type { EscalationConductor } from "../alerts/escalation/conductor.js";
import type { IncidentService } from "../alerts/incident/service.js";
import type { CommandBus } from "../commands/command-bus.js";

const body = z.object({ caregiver_id: z.string().min(1) });

/**
 * Development only (registered when `DEV_ENDPOINTS=1`): makes a caregiver "answer" so a demo
 * can be repeated without anyone really replying.
 */
export function registerDevRoutes(
  app: FastifyInstance,
  conductor: EscalationConductor,
  service: IncidentService,
  commands: CommandBus,
): void {
  app.post<{ Params: { id: string } }>("/api/dev/incidents/:id/simulate-reply", async (request, reply) => {
    const parsed = body.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid body" });
    const replied = await conductor.recordReply(request.params.id, parsed.data.caregiver_id);
    if (!replied) return reply.code(409).send({ error: "no sent step for this caregiver" });
    const outcome = await service.caregiverAction(request.params.id, { type: "ack", caregiver_id: parsed.data.caregiver_id });
    if (!outcome.ok) return reply.code(409).send({ error: outcome.error });
    return service.toView(outcome.incident);
  });

  // Sends a command to a wristband, to try its screen without an incident.
  app.post<{ Params: { deviceId: string } }>("/api/dev/devices/:deviceId/commands", async (request, reply) => {
    const parsed = newCommandSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid command" });
    return commands.enqueue(request.params.deviceId, parsed.data);
  });
}
