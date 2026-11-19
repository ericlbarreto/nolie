import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isOnline, type IncidentService } from "../alerts/incident/service.js";
import type { CaregiverAction } from "../alerts/incident/state-machine.js";

const resolutionSchema = z.enum(["false_alarm", "ok_confirmed", "help_arrived", "emergency_called"]);
const ackBody = z.object({ caregiver_id: z.string().min(1) });
const resolveBody = z.object({
  caregiver_id: z.string().min(1),
  resolution: resolutionSchema,
  note: z.string().max(500).optional(),
});
const falseAlarmBody = z.object({ caregiver_id: z.string().min(1), note: z.string().max(500).optional() });
const listQuery = z.object({
  status: z.enum(["open", "all"]).default("all"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export interface IncidentRouteOptions {
  /** If set, requests must send `Authorization: Bearer <token>`. A demo secret, not real authentication. */
  demoToken?: string;
  clock?: () => Date;
}

/** REST for the dashboard: status, incident list and detail, and the caregiver actions. */
export function registerIncidentRoutes(
  app: FastifyInstance,
  service: IncidentService,
  options: IncidentRouteOptions = {},
): void {
  const { demoToken, clock = () => new Date() } = options;

  const authorized = (request: FastifyRequest): boolean => {
    if (!demoToken) return true;
    const given = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${demoToken}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  const deny = (reply: FastifyReply) => reply.code(401).send({ error: "unauthorized" });

  app.get<{ Params: { personId: string } }>("/api/persons/:personId/status", async (request, reply) => {
    if (!authorized(request)) return deny(reply);
    const { personId } = request.params;
    if (!(await app.repository.getPerson(personId))) return reply.code(404).send({ error: "unknown person" });

    const now = clock();
    const [device] = await app.repository.listDevicesByPerson(personId);
    const [active] = await app.repository.findNonFinalByPerson(personId);
    return {
      person_id: personId,
      device: device
        ? {
            device_id: device.device_id,
            online: isOnline(device, now),
            battery: device.battery ?? null,
            wifi_rssi: device.wifi_rssi ?? null,
            last_seen_at: device.last_seen_at?.toISOString() ?? null,
          }
        : null,
      active_incident_id: active?.id ?? null,
    };
  });

  app.get<{ Params: { personId: string } }>("/api/persons/:personId/incidents", async (request, reply) => {
    if (!authorized(request)) return deny(reply);
    const query = listQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "invalid query" });
    const incidents = await app.repository.listIncidentsByPerson(request.params.personId, query.data);
    return { incidents: incidents.map((i) => service.toView(i)) };
  });

  app.get<{ Params: { id: string } }>("/api/incidents/:id", async (request, reply) => {
    if (!authorized(request)) return deny(reply);
    const incident = await app.repository.getIncident(request.params.id);
    if (!incident) return reply.code(404).send({ error: "unknown incident" });
    return service.toView(incident);
  });

  async function act(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
    parse: (body: unknown) => { ok: true; action: CaregiverAction } | { ok: false },
  ) {
    if (!authorized(request)) return deny(reply);
    const parsed = parse(request.body);
    if (!parsed.ok) return reply.code(400).send({ error: "invalid body" });
    if (!(await app.repository.getCaregiver(parsed.action.caregiver_id))) {
      return reply.code(400).send({ error: "unknown caregiver" });
    }
    const outcome = await service.caregiverAction(request.params.id, parsed.action);
    if (!outcome.ok) {
      return reply.code(outcome.error === "not_found" ? 404 : 409).send({ error: outcome.error });
    }
    return service.toView(outcome.incident);
  }

  app.post<{ Params: { id: string } }>("/api/incidents/:id/ack", (request, reply) =>
    act(request, reply, (body) => {
      const parsed = ackBody.safeParse(body);
      return parsed.success ? { ok: true, action: { type: "ack", caregiver_id: parsed.data.caregiver_id } } : { ok: false };
    }),
  );

  app.post<{ Params: { id: string } }>("/api/incidents/:id/resolve", (request, reply) =>
    act(request, reply, (body) => {
      const parsed = resolveBody.safeParse(body);
      return parsed.success
        ? {
            ok: true,
            action: {
              type: "resolve",
              caregiver_id: parsed.data.caregiver_id,
              resolution: parsed.data.resolution,
              note: parsed.data.note,
            },
          }
        : { ok: false };
    }),
  );

  app.post<{ Params: { id: string } }>("/api/incidents/:id/false-alarm", (request, reply) =>
    act(request, reply, (body) => {
      const parsed = falseAlarmBody.safeParse(body);
      return parsed.success
        ? { ok: true, action: { type: "false_alarm", caregiver_id: parsed.data.caregiver_id, note: parsed.data.note } }
        : { ok: false };
    }),
  );
}
