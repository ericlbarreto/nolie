import { phoneKey } from "../agent/channels/whatsapp/phone.js";
import type { Repository } from "../db/repository.js";
import type { ContactRow, PeopleDirectory } from "./store.js";

/**
 * People and caregivers come from the API's own `Repository` (the incident side owns them), so there is one
 * source of truth. A caregiver gets messages from this module only if they accepted WhatsApp (`consents_whatsapp`), and is
 * "asked first" (a checker) when they also are not a viewer. The order follows the escalation policy, then the order they were registered.
 * `whatsappOwnerOnly` (evaluator mode): only the verified owner of an active demo person counts as accepting
 * WhatsApp; every other member (the signup's "outra pessoa" too) is "Sem consentimento" here and gets calls only.
 */
export function repositoryDirectory(repo: Repository, o: { whatsappOwnerOnly?: boolean } = {}): PeopleDirectory {
  return {
    async profile(personId, caregiverId) {
      const m = (await repo.listMemberships(personId)).find((x) => x.caregiver_id === caregiverId);
      const c = m ? await repo.getCaregiver(caregiverId) : undefined;
      return m && c ? { caregiver_id: c.caregiver_id, name: c.name, phone: c.phone, label: m.label } : undefined;
    },
    async updateProfile(personId, caregiverId, patch) {
      const m = (await repo.listMemberships(personId)).find((x) => x.caregiver_id === caregiverId);
      const c = m ? await repo.getCaregiver(caregiverId) : undefined;
      if (!m || !c) return false;
      if (patch.name !== undefined || patch.phone !== undefined) await repo.upsertCaregiver({ ...c, ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.phone !== undefined ? { phone: patch.phone } : {}) });
      if (patch.label !== undefined) await repo.upsertMembership({ ...m, label: patch.label });
      return true;
    },
    // Only the address: rewriting the whole person would race a retirement (bringing the person back) or an access hash.
    updateHomeAddress: (personId, address) => repo.setPersonAddress(personId, address),
    async person(personId) {
      const p = await repo.getPerson(personId);
      // A retired evaluator's Seu José is gone for this module: a phrase still being transcribed when they left is not stored.
      return p && p.demo?.active !== false ? { id: p.person_id, name: p.display_name, age: p.age ?? null, address: p.address ?? null } : undefined;
    },
    async caregivers(personId): Promise<ContactRow[]> {
      const [memberships, policy, person] = await Promise.all([repo.listMemberships(personId), repo.getPolicy(personId), o.whatsappOwnerOnly ? repo.getPerson(personId) : undefined]);
      const ownerKey = person?.demo?.active ? person.demo.owner_phone_key : "";
      const policyOrder = new Map<string, number>();
      for (const step of [...(policy?.steps ?? [])].sort((a, b) => a.order - b.order)) {
        if (!policyOrder.has(step.caregiver_id)) policyOrder.set(step.caregiver_id, policyOrder.size);
      }
      const rank = (id: string, index: number) => policyOrder.get(id) ?? 100 + index;
      const rows: ContactRow[] = [];
      for (const [index, m] of memberships.entries()) {
        const c = await repo.getCaregiver(m.caregiver_id);
        if (!c) continue;
        const consents = m.channels.includes("whatsapp_message") && (!o.whatsappOwnerOnly || (!!ownerKey && phoneKey(c.phone) === ownerKey));
        const checker = m.role !== "viewer" && consents;
        rows.push({
          id: c.caregiver_id, elder_id: personId, name: c.name, phone: c.phone,
          role: m.kind === "family" ? "dependent" : "companion",
          is_checker: checker, checker_order: checker ? rank(c.caregiver_id, index) + 1 : 0, consents_whatsapp: consents,
        });
      }
      return rows.sort((a, b) => (a.checker_order || 999) - (b.checker_order || 999));
    },
  };
}
