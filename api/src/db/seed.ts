import { createHash } from "node:crypto";
import type { Repository } from "./repository.js";

export const DEMO_PERSON_ID = "person_seu_jose";
export const DEMO_DEVICE_ID = "wristband-001";
export const DEMO_CAREGIVERS = {
  maria: "cg_maria",
  pedro: "cg_pedro",
  ana: "cg_ana",
} as const;

/** Not a secret: the demo device token is only a placeholder until real device authentication exists. */
export const DEMO_DEVICE_TOKEN = "wristband-001-demo-token";

/**
 * Loads the demo data of the Paper UI: Seu José, his wristband, three caregivers
 * and the escalation policy (WhatsApp to Maria, then a call to Pedro, then SAMU guidance).
 * Safe to run many times: everything is an upsert. Phone numbers are fake unless `phones` gives real ones
 * (the server reads them from DEMO_PHONE_MARIA, DEMO_PHONE_PEDRO and DEMO_PHONE_ANA).
 */
export async function seedDemoData(
  repo: Repository,
  phones: Partial<Record<keyof typeof DEMO_CAREGIVERS, string>> = {},
): Promise<void> {
  await repo.upsertPerson({
    person_id: DEMO_PERSON_ID,
    display_name: "Seu José",
    age: 78,
    phone: "+55 00 00000-0000",
    // Demo data: change it in the database to the real home address.
    address: "Rua das Flores, 120, Centro",
    rooms: ["sala", "cozinha", "quarto", "banheiro"],
  });

  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.maria, name: "Maria", phone: phones.maria ?? "+55 00 00000-0001" });
  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.pedro, name: "Pedro", phone: phones.pedro ?? "+55 00 00000-0002" });
  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.ana, name: "Ana", phone: phones.ana ?? "+55 00 00000-0003" });

  await repo.upsertMembership({
    person_id: DEMO_PERSON_ID,
    caregiver_id: DEMO_CAREGIVERS.maria,
    label: "filha",
    kind: "family",
    role: "owner",
    channels: ["whatsapp_message"],
    accepts_ai_calls: false,
  });
  await repo.upsertMembership({
    person_id: DEMO_PERSON_ID,
    caregiver_id: DEMO_CAREGIVERS.pedro,
    label: "filho",
    kind: "family",
    role: "caregiver",
    channels: ["phone_call", "whatsapp_call"],
    accepts_ai_calls: true,
  });
  await repo.upsertMembership({
    person_id: DEMO_PERSON_ID,
    caregiver_id: DEMO_CAREGIVERS.ana,
    label: "neta",
    kind: "family",
    role: "caregiver",
    channels: ["whatsapp_message"],
    accepts_ai_calls: false,
  });

  await repo.upsertDevice({
    device_id: DEMO_DEVICE_ID,
    person_id: DEMO_PERSON_ID,
    token_hash: createHash("sha256").update(DEMO_DEVICE_TOKEN).digest("hex"),
  });

  await repo.upsertPolicy({
    person_id: DEMO_PERSON_ID,
    triage_wait_s: 20,
    failure_retry_s: 10,
    samu_guidance_after_s: 120,
    steps: [
      { order: 1, caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 120 },
      { order: 2, caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 120 },
    ],
  });
}
