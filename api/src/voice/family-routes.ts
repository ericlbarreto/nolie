import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { familyCreateSchema, familyPatchSchema, type FamilyMember } from "@nolie/shared";
import { samePhone } from "../agent/channels/whatsapp/phone.js";
import { withPersonLock } from "../db/person-lock.js";
import type { Repository } from "../db/repository.js";
import type { DemoPhoneRules } from "../onboarding/phones.js";
import { DEMO_CAREGIVERS } from "../db/seed.js";
import type { Caregiver, Channel, EscalationPolicy, Membership } from "../db/types.js";
import { bearerAuthorizer } from "../routes/authorize.js";
import { channelAllowed } from "../routes/policy.js";
import { changed, type Deps } from "./engine.js";
import { guardPersonRoutes } from "./person-routes.js";

/**
 * The family settings (`/api/persons/:personId/family`): who is in the family and how each one is told.
 * The screen has two switches per person, WhatsApp and call; the stored channels are rebuilt from them.
 * Every write runs inside the person lock (shared with `PUT /escalation-policy`) and is refused (409) before
 * anything is stored when it would leave nobody on WhatsApp (`last_whatsapp`), an alert order with no steps
 * (`last_step`), or two people with the same phone (`phone_in_use`). Steps that depend on a switched-off
 * channel or on someone who left are dropped from the policy. Evaluator mode adds `phoneRules`: the owner's verified
 * phone does not change (`owner_phone_locked`) and no member takes another signup's owner phone (`phone_in_use`).
 */
export interface FamilyRoutesOptions {
  deps: Deps;
  repository: Repository;
  demoToken?: string;
  /** Evaluator mode: the owner's phone is locked (`owner_phone_locked`) and no member takes another signup's owner phone (`phone_in_use`). */
  phoneRules?: DemoPhoneRules;
}

/** There is no login yet: every consent switched on in the app is recorded as given by "app". */
const CONSENTED_BY = "app";

/** Seeded members have no `created_at`: they keep the order of the seed. */
const SEED_ORDER: string[] = [DEMO_CAREGIVERS.maria, DEMO_CAREGIVERS.pedro, DEMO_CAREGIVERS.ana];

type Row = { membership: Membership; caregiver: Caregiver };

const receivesWhatsapp = (m: Membership) => channelAllowed(m, "whatsapp_message");
const receivesCall = (m: Membership) => channelAllowed(m, "phone_call");

function view({ membership: m, caregiver: c }: Row): FamilyMember {
  return { caregiver_id: c.caregiver_id, name: c.name, phone: c.phone, label: m.label, is_owner: m.role === "owner", receive_whatsapp: receivesWhatsapp(m), receive_call: receivesCall(m) };
}

/** Owner first, then the seeded members in seed order, then by when they were added, then by name. */
function byScreenOrder(a: Row, b: Row): number {
  const owner = Number(b.membership.role === "owner") - Number(a.membership.role === "owner");
  if (owner) return owner;
  const rank = (r: Row) => {
    if (r.membership.created_at) return [1, r.membership.created_at.getTime()];
    const seed = SEED_ORDER.indexOf(r.caregiver.caregiver_id);
    return [0, seed === -1 ? SEED_ORDER.length : seed];
  };
  const [ga, va] = rank(a);
  const [gb, vb] = rank(b);
  return ga! - gb! || va! - vb! || a.caregiver.name.localeCompare(b.caregiver.name, "pt-BR");
}

/** The channels the two switches stand for. Any other stored channel (an old `whatsapp_call`) goes away. */
function channelsOf(whatsapp: boolean, call: boolean): Channel[] {
  return [...(whatsapp ? (["whatsapp_message"] as const) : []), ...(call ? (["phone_call"] as const) : [])];
}

/** Keeps the steps the members still allow, numbered 1..n. */
function prunedSteps(policy: EscalationPolicy, members: Membership[]): EscalationPolicy["steps"] {
  return policy.steps
    .filter((step) => {
      const m = members.find((x) => x.caregiver_id === step.caregiver_id);
      return !!m && channelAllowed(m, step.channel);
    })
    .map((step, index) => ({ ...step, order: index + 1 }));
}

class Refusal {
  constructor(readonly status: number, readonly error: string) {}
}

export function registerFamilyRoutes(host: FastifyInstance, o: FamilyRoutesOptions): void {
  const { deps, repository: repo } = o;
  const authorized = bearerAuthorizer(o.demoToken);

  host.register(async (app) => {
    guardPersonRoutes(app, authorized);

    const known = async (personId: string) => !!(await repo.getPerson(personId));

    const rows = async (personId: string): Promise<Row[]> => {
      const out: Row[] = [];
      for (const membership of await repo.listMemberships(personId)) {
        const caregiver = await repo.getCaregiver(membership.caregiver_id);
        if (caregiver) out.push({ membership, caregiver });
      }
      return out.sort(byScreenOrder);
    };

    /**
     * Checks the family as it would be after the change and, if it holds, stores the pruned policy.
     * `after` has every membership that stays, with the change applied.
     */
    const checkAndPrune = async (personId: string, before: Membership[], after: Membership[]): Promise<EscalationPolicy | undefined> => {
      if (before.some(receivesWhatsapp) && !after.some(receivesWhatsapp)) throw new Refusal(409, "last_whatsapp");
      const policy = await repo.getPolicy(personId);
      if (!policy) return undefined;
      const steps = prunedSteps(policy, after);
      if (policy.steps.length > 0 && steps.length === 0) throw new Refusal(409, "last_step");
      const same = steps.length === policy.steps.length && steps.every((s, i) => s.order === policy.steps[i]!.order);
      return same ? undefined : { ...policy, steps };
    };

    /** Same equivalence as the WhatsApp router: a mobile with or without its extra 9 is one phone. */
    const phoneTaken = (family: Row[], phone: string, except?: string) =>
      family.some((r) => r.caregiver.caregiver_id !== except && samePhone(r.caregiver.phone, phone));

    /** Runs a write in the person lock; a Refusal becomes its status and code. */
    const write = async <T>(personId: string, reply: { code: (n: number) => { send: (b: unknown) => unknown } }, fn: () => Promise<T>) => {
      try {
        const result = await withPersonLock(personId, fn);
        changed(deps, personId);
        return result;
      } catch (e) {
        if (e instanceof Refusal) return reply.code(e.status).send({ error: e.error });
        throw e;
      }
    };

    app.get<{ Params: { personId: string } }>("/api/persons/:personId/family", async (req, reply) => {
      if (!(await known(req.params.personId))) return reply.code(404).send({ error: "person_not_found" });
      return { members: (await rows(req.params.personId)).map(view) };
    });

    app.post<{ Params: { personId: string } }>("/api/persons/:personId/family", async (req, reply) => {
      const { personId } = req.params;
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      const body = familyCreateSchema.parse(req.body);
      return write(personId, reply, async () => {
        if (phoneTaken(await rows(personId), body.phone)) throw new Refusal(409, "phone_in_use");
        const refused = await o.phoneRules?.check(personId, undefined, body.phone);
        if (refused) throw new Refusal(409, refused);
        const now = deps.now();
        const caregiver: Caregiver = { caregiver_id: `cg_${randomBytes(4).toString("hex")}`, name: body.name, phone: body.phone };
        const channels = channelsOf(body.receive_whatsapp, body.receive_call);
        const membership: Membership = {
          person_id: personId, caregiver_id: caregiver.caregiver_id, label: body.label, kind: "family", role: "caregiver",
          channels, accepts_ai_calls: body.receive_call, created_at: now,
          ...(channels.length ? { consented_at: now, consented_by: CONSENTED_BY } : {}),
        };
        await repo.upsertCaregiver(caregiver);
        await repo.upsertMembership(membership);
        return { ok: true, member: view({ membership, caregiver }) };
      });
    });

    app.put<{ Params: { personId: string; caregiverId: string } }>("/api/persons/:personId/family/:caregiverId", async (req, reply) => {
      const { personId, caregiverId } = req.params;
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      const patch = familyPatchSchema.parse(req.body);
      return write(personId, reply, async () => {
        const family = await rows(personId);
        const row = family.find((r) => r.caregiver.caregiver_id === caregiverId);
        if (!row) throw new Refusal(404, "caregiver_not_found");
        if (patch.phone !== undefined && phoneTaken(family, patch.phone, caregiverId)) throw new Refusal(409, "phone_in_use");
        const refused = patch.phone !== undefined ? await o.phoneRules?.check(personId, caregiverId, patch.phone) : undefined;
        if (refused) throw new Refusal(409, refused);

        const old = row.membership;
        const whatsapp = patch.receive_whatsapp ?? receivesWhatsapp(old);
        const call = patch.receive_call ?? receivesCall(old);
        const switchedOn = (whatsapp && !receivesWhatsapp(old)) || (call && !receivesCall(old));
        const now = deps.now();
        const membership: Membership = {
          ...old,
          ...(patch.label !== undefined ? { label: patch.label } : {}),
          channels: channelsOf(whatsapp, call),
          accepts_ai_calls: call,
          ...(switchedOn ? { consented_at: now, consented_by: CONSENTED_BY } : {}),
        };
        const before = family.map((r) => r.membership);
        const policy = await checkAndPrune(personId, before, before.map((m) => (m.caregiver_id === caregiverId ? membership : m)));

        const caregiver: Caregiver = { ...row.caregiver, ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.phone !== undefined ? { phone: patch.phone } : {}) };
        await repo.upsertCaregiver(caregiver);
        await repo.upsertMembership(membership);
        if (policy) await repo.upsertPolicy(policy);
        return { ok: true, member: view({ membership, caregiver }) };
      });
    });

    app.delete<{ Params: { personId: string; caregiverId: string } }>("/api/persons/:personId/family/:caregiverId", async (req, reply) => {
      const { personId, caregiverId } = req.params;
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      return write(personId, reply, async () => {
        const before = (await rows(personId)).map((r) => r.membership);
        const leaving = before.find((m) => m.caregiver_id === caregiverId);
        if (!leaving) throw new Refusal(404, "caregiver_not_found");
        if (leaving.role === "owner") throw new Refusal(409, "cannot_remove_owner");
        const policy = await checkAndPrune(personId, before, before.filter((m) => m !== leaving));

        await repo.deleteMembership(personId, caregiverId);
        if (policy) await repo.upsertPolicy(policy);
        const unassigned = await deps.store.unassignTasksOf(personId, caregiverId);
        return { ok: true, unassigned_tasks: unassigned };
      });
    });
  });
}
