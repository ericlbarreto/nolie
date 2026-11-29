import { phoneKey } from "../agent/channels/whatsapp/phone.js";
import type { Repository } from "../db/repository.js";

export type DemoPhoneRefusal = "owner_phone_locked" | "phone_in_use";

/**
 * Evaluator mode: the phone rules of the profile and family settings on top of "one phone per family".
 * - The owner's phone is the number that confirmed the signup by WhatsApp: it does not change without a new
 *   verification (`owner_phone_locked`). The same number in another spelling (with or without the mobile's 9) is fine.
 * - No member may take the verified owner's phone of ANOTHER active signup (`phone_in_use`), so a number never
 *   receives one evaluator's alerts while it is another evaluator's verified WhatsApp. (The signup's own "outra
 *   pessoa" may repeat across signups: it only gets the call.)
 */
export interface DemoPhoneRules {
  /** `caregiverId`: the member whose phone changes (left out when a member is added). */
  check(personId: string, caregiverId: string | undefined, phone: string): Promise<DemoPhoneRefusal | undefined>;
}

export function demoPhoneRules(repo: Pick<Repository, "getPerson" | "getCaregiver" | "listMemberships" | "findActiveDemoPersonByOwnerPhone">): DemoPhoneRules {
  return {
    async check(personId, caregiverId, phone) {
      const demo = (await repo.getPerson(personId))?.demo;
      if (caregiverId && demo?.owner_phone_key) {
        const [membership, caregiver] = await Promise.all([
          repo.listMemberships(personId).then((all) => all.find((m) => m.caregiver_id === caregiverId)),
          repo.getCaregiver(caregiverId),
        ]);
        const isOwner = membership?.role === "owner" || (!!caregiver && phoneKey(caregiver.phone) === demo.owner_phone_key);
        if (isOwner && phoneKey(phone) !== demo.owner_phone_key) return "owner_phone_locked";
      }
      const other = await repo.findActiveDemoPersonByOwnerPhone(phone);
      if (other && other.person_id !== personId) return "phone_in_use";
      return undefined;
    },
  };
}
