import { createHash, randomBytes } from "node:crypto";
import type { Repository } from "./repository.js";
import type { Caregiver, Channel, DemoInfo, Membership, PolicyStep } from "./types.js";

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

/** The seed's alert order: WhatsApp to Maria, then a call to Pedro. */
const DEMO_STEPS: PolicyStep[] = [
  { order: 1, caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 120 },
  { order: 2, caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 120 },
];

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
  await convertWhatsappCall(repo);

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
    triage_wait_s: 5, // the answer window after a fall: 5 s for the final demo (was 20)
    failure_retry_s: 10,
    samu_guidance_after_s: 120,
    steps: DEMO_STEPS,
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
 * The WhatsApp call channel no longer exists: convert it, for every person in the database, in memberships and
 * policy steps. Deliberately goes against "what is stored wins" (fillMissing): old databases hold it from earlier
 * seeds, and a membership that still has it makes every later family edit drop the step (409 last_step).
 * - Membership: `whatsapp_call` becomes `phone_call` when the member accepts AI calls; otherwise it is removed
 *   (a WhatsApp message they already had stays). No consent is invented.
 * - Step: becomes `phone_call` when the member accepts AI calls, else `whatsapp_message` when the member has that
 *   channel, else it goes. A converted step equal to one already in the order is not repeated.
 * - The order is never stored empty. If every step would go: the demo person gets the seed steps that its current
 *   members allow; any other person (or the demo one when none of those is allowed) keeps the old steps untouched
 *   and a warning is logged, since a real family's order cannot be invented and an empty one would call nobody.
 */
async function convertWhatsappCall(repo: Repository): Promise<void> {
  for (const personId of await repo.listPersonIds()) {
    const members: Membership[] = [];
    for (const membership of await repo.listMemberships(personId)) {
      if (!membership.channels.includes(LEGACY_CHANNEL)) {
        members.push(membership);
        continue;
      }
      const kept = membership.channels.filter((c) => c !== LEGACY_CHANNEL);
      const channels: Channel[] = membership.accepts_ai_calls && !kept.includes("phone_call") ? [...kept, "phone_call"] : kept;
      const converted = { ...membership, channels };
      await repo.upsertMembership(converted);
      members.push(converted);
    }

    const policy = await repo.getPolicy(personId);
    if (!policy?.steps.some((step) => step.channel === LEGACY_CHANNEL)) continue;
    const steps: PolicyStep[] = [];
    for (const step of policy.steps) {
      const channel = step.channel === LEGACY_CHANNEL ? replacementChannel(members.find((m) => m.caregiver_id === step.caregiver_id)) : step.channel;
      if (!channel) continue;
      if (step.channel === LEGACY_CHANNEL && steps.some((s) => s.caregiver_id === step.caregiver_id && s.channel === channel)) continue;
      steps.push({ ...step, channel });
    }
    if (steps.length === 0 && personId === DEMO_PERSON_ID) {
      steps.push(...DEMO_STEPS.filter((step) => {
        const m = members.find((x) => x.caregiver_id === step.caregiver_id);
        return !!m && channelAllowed(m, step.channel);
      }));
    }
    if (steps.length === 0) {
      console.warn(`seed: the alert order of ${personId} has only whatsapp_call steps that cannot be converted; kept as is, fix it in the app`);
      continue;
    }
    await repo.upsertPolicy({ ...policy, steps: steps.map((step, index) => ({ ...step, order: index + 1 })) });
  }
}

/** Same rule as `channelAllowed` (routes/policy.ts), kept here so the db layer does not import the routes. */
function channelAllowed(member: Membership, channel: Channel): boolean {
  return member.channels.includes(channel) && (channel !== "phone_call" || member.accepts_ai_calls);
}

/** The channel a legacy `whatsapp_call` step becomes for this member, or undefined when none is allowed. */
function replacementChannel(member: Membership | undefined): Channel | undefined {
  if (!member) return undefined;
  if (channelAllowed(member, "phone_call")) return "phone_call";
  if (channelAllowed(member, "whatsapp_message")) return "whatsapp_message";
  return undefined;
}

const LEGACY_CHANNEL = "whatsapp_call" as const;

export interface DemoPersonFamily {
  personId: string;
  /** The evaluator: WhatsApp, and also the call when there is no `callee`. */
  owner: { caregiverId: string; name: string; phone: string };
  /** A second person who only gets the call. */
  callee: { caregiverId: string; name: string; phone: string } | null;
  waitS: number;
  address: string;
  deviceId: string;
  now: Date;
  /**
   * The demo record (evaluator mode). Written with the person, before anything else: the unique owner phone is
   * claimed first, so a DuplicateKeyError leaves nothing behind.
   */
  demo?: DemoInfo;
}

/**
 * Creates a complete "Seu José" for one evaluator: the person, the caregivers, their memberships, the escalation
 * policy and a wristband. Unlike `seedDemoData` it writes unconditionally (the caller creates it once, at signup).
 */
export async function seedDemoPersonFamily(repo: Repository, p: DemoPersonFamily): Promise<void> {
  await repo.upsertPerson({
    person_id: p.personId,
    display_name: "Seu José",
    age: 78,
    phone: "+55 00 00000-0000",
    address: p.address,
    rooms: ["sala", "cozinha", "quarto", "banheiro"],
    ...(p.demo ? { demo: p.demo } : {}),
  });
  await repo.upsertCaregiver({ caregiver_id: p.owner.caregiverId, name: p.owner.name, phone: p.owner.phone });
  const ownerCalls = p.callee === null;
  await repo.upsertMembership({
    person_id: p.personId,
    caregiver_id: p.owner.caregiverId,
    label: "avaliador",
    kind: "family",
    role: "owner",
    channels: ownerCalls ? ["whatsapp_message", "phone_call"] : ["whatsapp_message"],
    accepts_ai_calls: ownerCalls,
    consented_at: p.now,
    consented_by: "whatsapp_verified",
  });
  if (p.callee) {
    await repo.upsertCaregiver({ caregiver_id: p.callee.caregiverId, name: p.callee.name, phone: p.callee.phone });
    await repo.upsertMembership({
      person_id: p.personId,
      caregiver_id: p.callee.caregiverId,
      label: "contato",
      kind: "family",
      role: "caregiver",
      channels: ["phone_call"],
      accepts_ai_calls: true,
      consented_at: p.now,
      consented_by: "whatsapp_verified",
    });
  }
  // Not used in evaluator mode (the web app plays the wristband), but the record needs one.
  await repo.upsertDevice({ device_id: p.deviceId, person_id: p.personId, token_hash: randomBytes(32).toString("hex") });
  await repo.upsertPolicy({
    person_id: p.personId,
    triage_wait_s: 5, // the answer window after a fall: 5 s for the final demo (was 20)
    failure_retry_s: 10,
    samu_guidance_after_s: 120,
    steps: [
      { order: 1, caregiver_id: p.owner.caregiverId, channel: "whatsapp_message", wait_s: p.waitS },
      { order: 2, caregiver_id: (p.callee ?? p.owner).caregiverId, channel: "phone_call", wait_s: p.waitS },
    ],
  });
}
