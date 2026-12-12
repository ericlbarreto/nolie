import type { FastifyInstance } from "fastify";
import { policyUpdateSchema } from "@nolie/shared";
import { withPersonLock } from "../db/person-lock.js";
import type { Repository } from "../db/repository.js";
import type { Channel, Membership } from "../db/types.js";
import { bearerAuthorizer } from "./authorize.js";
import { policyView } from "./dashboard.js";

/** Used when a person has no policy yet: the wristband's window to answer. 5 s for the Hack Brasil final demo (was 20). */
export const DEFAULT_TRIAGE_WAIT_S = 5;

/**
 * Whether a step on this channel can reach this caregiver: the channel is listed and, for an automated call,
 * they accepted automated calls. The same rule as the escalation conductor, which skips a step that breaks it.
 */
export function channelAllowed(membership: Membership, channel: Channel): boolean {
  const isCall = channel === "phone_call" || channel === "whatsapp_call";
  return membership.channels.includes(channel) && (!isCall || membership.accepts_ai_calls);
}

/**
 * Who is told, in which order and how long to wait (the escalation policy). Changing it affects the
 * next incident only: a running escalation keeps the copy it started with.
 */
export function registerPolicyRoutes(app: FastifyInstance, repo: Repository, demoToken?: string): void {
  const authorized = bearerAuthorizer(demoToken);

  app.get<{ Params: { personId: string } }>("/api/persons/:personId/escalation-policy", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const policy = await repo.getPolicy(request.params.personId);
    if (!policy) return reply.code(404).send({ error: "no policy" });
    return policyView(repo, policy);
  });

  app.put<{ Params: { personId: string } }>("/api/persons/:personId/escalation-policy", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const { personId } = request.params;
    if (!(await repo.getPerson(personId))) return reply.code(404).send({ error: "unknown person" });
    const parsed = policyUpdateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid body" });

    // In the person lock: the family settings change memberships under the same lock, so a step is never
    // checked against a membership that is being switched off at that moment.
    const refusal = await withPersonLock(personId, async () => {
      const memberships = await repo.listMemberships(personId);
      for (const step of parsed.data.steps) {
        const membership = memberships.find((m) => m.caregiver_id === step.caregiver_id);
        if (!membership) return { error: "not_a_member", caregiver_id: step.caregiver_id };
        if (!channelAllowed(membership, step.channel)) return { error: "channel_not_allowed", caregiver_id: step.caregiver_id, channel: step.channel };
      }

      const current = await repo.getPolicy(personId);
      await repo.upsertPolicy({
        person_id: personId,
        triage_wait_s: current?.triage_wait_s ?? DEFAULT_TRIAGE_WAIT_S,
        failure_retry_s: parsed.data.failure_retry_s ?? current?.failure_retry_s ?? 10,
        samu_guidance_after_s: parsed.data.samu_guidance_after_s ?? current?.samu_guidance_after_s ?? 120,
        steps: parsed.data.steps.map((step, index) => ({ order: index + 1, ...step })),
      });
      return undefined;
    });
    if (refusal) return reply.code(400).send(refusal);
    return policyView(repo, (await repo.getPolicy(personId))!);
  });
}
