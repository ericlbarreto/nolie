import { createHash } from "node:crypto";
import type { Repository } from "./repository.js";
import type { Caregiver } from "./types.js";

export const DEMO_PERSON_ID = "person_seu_jose";
export const DEMO_DEVICE_ID = "wristband-001";
export const DEMO_CAREGIVERS = {
  maria: "cg_maria",
  pedro: "cg_pedro",
  ana: "cg_ana",
} as const;

/** Fictional home address shared by both seeds (the incident side and the listening module). */
export const DEMO_ADDRESS = { address: "Rua das Flores, 120, Centro", city: "São Paulo" } as const;

export interface SeedOptions {
  /** false = do not write the demo address (default true). An existing address is always kept. */
  address?: boolean;
}

/** Not a secret: the demo device token is only a placeholder until real device authentication exists. */
export const DEMO_DEVICE_TOKEN = "wristband-001-demo-token";

/**
 * Loads the demo data of the Paper UI: Seu José, his wristband, three caregivers
 * and the escalation policy (WhatsApp to Maria, then a call to Pedro, then SAMU guidance).
 * Safe to run on every start: a record that already exists keeps every stored field (what the family
 * saved in the app wins) and only gets the fields it lacks, so new seed fields still reach old databases.
 * Phone numbers are fake unless `phones` gives real ones
 * (the server reads them from DEMO_PHONE_MARIA, DEMO_PHONE_PEDRO and DEMO_PHONE_ANA).
 */
/** The stored record wins field by field; the seed only fills what the stored one lacks. */
function fillMissing<T extends object>(seed: T, stored: T | undefined): T {
  if (!stored) return seed;
  const kept = Object.fromEntries(Object.entries(stored).filter(([, value]) => value !== undefined));
  return { ...seed, ...kept };
}

export async function seedDemoData(
  repo: Repository,
  phones: Partial<Record<keyof typeof DEMO_CAREGIVERS, string>> = {},
  opts: SeedOptions = {},
): Promise<void> {
  await repo.upsertPerson(fillMissing({
    person_id: DEMO_PERSON_ID,
    display_name: "Seu José",
    age: 78,
    phone: "+55 00 00000-0000",
    // Demo data: change it in the database to the real home address.
    ...(opts.address === false ? {} : { address: DEMO_ADDRESS.address }),
    rooms: ["sala", "cozinha", "quarto", "banheiro"],
  }, await repo.getPerson(DEMO_PERSON_ID)));

  await seedCaregiver(repo, { caregiver_id: DEMO_CAREGIVERS.maria, name: "Maria", phone: "+55 00 00000-0001" }, phones.maria);
  await seedCaregiver(repo, { caregiver_id: DEMO_CAREGIVERS.pedro, name: "Pedro", phone: "+55 00 00000-0002" }, phones.pedro);
  await seedCaregiver(repo, { caregiver_id: DEMO_CAREGIVERS.ana, name: "Ana", phone: "+55 00 00000-0003" }, phones.ana);

  // The family edits the members in the app, so the seed only creates its members for a person who has none yet.
  // Otherwise a removed member would come back on every restart.
  const existing = await repo.listMemberships(DEMO_PERSON_ID);
  if (existing.length === 0) {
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
      channels: ["phone_call"],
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
  }
  await dropWhatsappCall(repo);

  await repo.upsertDevice(
    fillMissing(
      {
        device_id: DEMO_DEVICE_ID,
        person_id: DEMO_PERSON_ID,
        token_hash: createHash("sha256").update(DEMO_DEVICE_TOKEN).digest("hex"),
      },
      await repo.getDevice(DEMO_DEVICE_ID),
    ),
  );

  await repo.upsertPolicy(fillMissing({
    person_id: DEMO_PERSON_ID,
    triage_wait_s: 20,
    failure_retry_s: 10,
    samu_guidance_after_s: 120,
    steps: [
      { order: 1, caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 120 },
      { order: 2, caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 120 },
    ],
  }, await repo.getPolicy(DEMO_PERSON_ID)));
}

/**
 * A given phone (DEMO_PHONE_*) replaces the stored one only for a new caregiver or while the stored phone
 * is still the fake one of the seed; a phone edited in the app is never overwritten.
 */
async function seedCaregiver(repo: Repository, seed: Caregiver, phone: string | undefined): Promise<void> {
  const stored = await repo.getCaregiver(seed.caregiver_id);
  const merged = fillMissing(seed, stored);
  const phoneIsSeed = !stored || stored.phone === seed.phone;
  await repo.upsertCaregiver(phone && phoneIsSeed ? { ...merged, phone } : merged);
}

/**
 * The WhatsApp call channel no longer exists: remove it from the demo person's memberships and policy steps.
 * Deliberately goes against "what is stored wins" (fillMissing): old databases hold it from earlier seeds.
 */
async function dropWhatsappCall(repo: Repository): Promise<void> {
  for (const membership of await repo.listMemberships(DEMO_PERSON_ID)) {
    if (!membership.channels.includes(LEGACY_CHANNEL)) continue;
    await repo.upsertMembership({ ...membership, channels: membership.channels.filter((c) => c !== LEGACY_CHANNEL) });
  }
  const policy = await repo.getPolicy(DEMO_PERSON_ID);
  if (policy?.steps.some((step) => step.channel === LEGACY_CHANNEL)) {
    const steps = policy.steps.filter((step) => step.channel !== LEGACY_CHANNEL).map((step, index) => ({ ...step, order: index + 1 }));
    await repo.upsertPolicy({ ...policy, steps });
  }
}

const LEGACY_CHANNEL = "whatsapp_call" as const;
