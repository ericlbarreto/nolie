import type { FastifyInstance } from "fastify";
import type { DayTimeline, Overview, PolicyView, WeekStats } from "@nolie/shared";
import { isOnline, type IncidentService } from "../alerts/incident/service.js";
import type { Repository } from "../db/repository.js";
import type { EscalationPolicy, Incident } from "../db/types.js";
import { bearerAuthorizer } from "./authorize.js";

/** A calendar date that exists: 2026-02-30 is refused. */
function isRealDate(date: string): boolean {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(date);
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Brasília time is UTC-3 all year (no daylight saving since 2019). */
const BRASILIA_OFFSET_MS = 3 * 60 * 60 * 1000;

/** The answer window the screens get, whatever is stored: 5 s for the final demo. Remove to honour each policy again. */
export const DEMO_MAX_TRIAGE_WAIT_S = 5;

export async function policyView(repo: Repository, policy: EscalationPolicy): Promise<PolicyView> {
  const steps = [];
  for (const step of [...policy.steps].sort((a, b) => a.order - b.order)) {
    const caregiver = await repo.getCaregiver(step.caregiver_id);
    steps.push({
      order: step.order,
      caregiver_id: step.caregiver_id,
      caregiver_name: caregiver?.name ?? step.caregiver_id,
      channel: step.channel,
      wait_s: step.wait_s,
    });
  }
  return {
    // Hack Brasil final demo: at most DEMO_MAX_TRIAGE_WAIT_S, also for policies stored before the change (they kept 20).
    triage_wait_s: Math.min(policy.triage_wait_s, DEMO_MAX_TRIAGE_WAIT_S),
    failure_retry_s: policy.failure_retry_s,
    samu_guidance_after_s: policy.samu_guidance_after_s,
    steps,
  };
}

const isFalseAlarm = (i: Incident) => i.status === "cancelled" || i.status === "dismissed" || i.resolution === "false_alarm";

export function weekStats(incidents: Incident[], now: Date): WeekStats {
  const recent = incidents.filter((i) => now.getTime() - i.opened_at.getTime() <= WEEK_MS);
  const real = recent.filter((i) => !isFalseAlarm(i));
  return {
    falls: real.filter((i) => i.type === "fall").length,
    sos: real.filter((i) => i.type === "sos").length,
    false_alarms: recent.length - real.length,
    total: recent.length,
  };
}

const RESOLUTION_TEXT: Record<string, string> = {
  false_alarm: "falso alarme",
  ok_confirmed: "estava bem",
  help_arrived: "ajuda chegou",
  emergency_called: "SAMU acionado",
};

const STATUS_TEXT: Record<string, string> = {
  detected: "em verificação",
  alarm: "alarme tocando",
  escalating: "avisando a família",
  acknowledged: "alguém viu o alerta",
  dismissed: "movimento normal, sem alerta",
  cancelled: "cancelado na pulseira",
};

function incidentTitle(incident: Incident): string {
  const base = incident.type === "sos" ? "Pedido de ajuda (SOS)" : "Possível queda";
  const detail = incident.status === "resolved" ? RESOLUTION_TEXT[incident.resolution ?? ""] ?? "encerrado" : STATUS_TEXT[incident.status];
  return `${base}: ${detail}`;
}

/** Brasília calendar day (YYYY-MM-DD) of an instant. */
export const brasiliaDate = (instant: Date): string => new Date(instant.getTime() - BRASILIA_OFFSET_MS).toISOString().slice(0, 10);

export interface DashboardRouteOptions {
  demoToken?: string;
  clock?: () => Date;
}

/** Reads for the home screen and the day timeline (docs/20-ui-to-api-map.md). */
export function registerDashboardRoutes(
  app: FastifyInstance,
  repo: Repository,
  service: IncidentService,
  options: DashboardRouteOptions = {},
): void {
  const authorized = bearerAuthorizer(options.demoToken);
  const now = () => (options.clock ?? (() => new Date()))();

  app.get<{ Params: { personId: string } }>("/api/persons/:personId/overview", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const { personId } = request.params;
    const person = await repo.getPerson(personId);
    if (!person) return reply.code(404).send({ error: "unknown person" });
    const at = now();

    const device = (await repo.listDevicesByPerson(personId))[0];
    const active = (await repo.findNonFinalByPerson(personId))[0];
    const memberships = await repo.listMemberships(personId);
    const members = [];
    for (const m of memberships) {
      const caregiver = await repo.getCaregiver(m.caregiver_id);
      members.push({
        caregiver_id: m.caregiver_id,
        name: caregiver?.name ?? m.caregiver_id,
        label: m.label,
        kind: m.kind,
        role: m.role,
        channels: m.channels,
        accepts_ai_calls: m.accepts_ai_calls,
      });
    }
    const policy = await repo.getPolicy(personId);
    const recent = await repo.listIncidentsByPerson(personId, { limit: 200 });

    const body: Overview = {
      person: { person_id: person.person_id, display_name: person.display_name, age: person.age, rooms: person.rooms },
      device: device
        ? {
            device_id: device.device_id,
            online: isOnline(device, at),
            battery: device.battery,
            wifi_rssi: device.wifi_rssi,
            last_seen_at: device.last_seen_at?.toISOString(),
          }
        : null,
      active_incident: active ? service.toView(active) : null,
      members,
      policy: policy ? await policyView(repo, policy) : null,
      last_7_days: weekStats(recent, at),
    };
    return body;
  });

  app.get<{ Params: { personId: string }; Querystring: { date?: string } }>(
    "/api/persons/:personId/timeline",
    async (request, reply) => {
      if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
      const { personId } = request.params;
      if (!(await repo.getPerson(personId))) return reply.code(404).send({ error: "unknown person" });
      const date = request.query.date ?? brasiliaDate(now());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRealDate(date)) {
        return reply.code(400).send({ error: "date must be YYYY-MM-DD" });
      }
      const start = new Date(Date.parse(`${date}T00:00:00Z`) + BRASILIA_OFFSET_MS);
      const end = new Date(start.getTime() + DAY_MS);
      const incidents = await repo.listIncidentsByPerson(personId, { limit: 200 }); // demo cap: no paging yet
      const items = incidents
        .filter((i) => i.opened_at >= start && i.opened_at < end)
        .sort((a, b) => a.opened_at.getTime() - b.opened_at.getTime())
        .map((i) => ({
          at: i.opened_at.toISOString(),
          kind: "incident" as const,
          incident_id: i.id,
          type: i.type,
          status: i.status,
          resolution: i.resolution,
          title: incidentTitle(i),
          address: i.location?.address,
        }));
      const body: DayTimeline = { date, items };
      return body;
    },
  );
}
