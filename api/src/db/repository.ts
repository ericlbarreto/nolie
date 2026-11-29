import type {
  Caregiver,
  Device,
  EscalationPolicy,
  Incident,
  Membership,
  NewIncident,
  Person,
} from "./types.js";

export interface DeviceStatusPatch {
  last_seen_at?: Date;
  battery?: number;
  wifi_rssi?: number;
  firmware?: string;
  boot_id?: string;
}

export interface DeviceEventRecord {
  device_id: string;
  event_id: string;
  type: string;
  received_at: Date;
  payload: unknown;
}

export interface ListIncidentsOptions {
  /** "open" = not in a final status. Default "all". */
  status?: "open" | "all";
  /** Default 50. */
  limit?: number;
}

/** Thrown when creating an incident whose `key` already exists. */
export class DuplicateKeyError extends Error {
  constructor(key: string) {
    super(`duplicate key: ${key}`);
    this.name = "DuplicateKeyError";
  }
}

/**
 * Storage for everything the alerts code needs. Two implementations:
 * an in-memory twin (tests, no database) and MongoDB (Mongoose).
 * Both must pass the same contract suite (api/test/db/repository.contract.ts).
 */
/** How long a phone's last inbound WhatsApp time is kept (48 h: twice Meta's 24 h window). */
export const WHATSAPP_INBOUND_TTL_S = 48 * 3600;

export interface Repository {
  /**
   * Throws DuplicateKeyError when the person is an active demo person and another active demo person has the
   * same `demo.owner_phone_key`, or when one of its `demo.access_hashes` belongs to another person.
   */
  upsertPerson(person: Person): Promise<void>;
  getPerson(personId: string): Promise<Person | undefined>;
  /**
   * Sets only the home address (one targeted update: a concurrent retirement or access hash is never lost).
   * False when the person is unknown or a retired demo person, whose address stays erased.
   */
  setPersonAddress(personId: string, address: string): Promise<boolean>;
  /** Every person id known to the database: people, plus anyone a membership or a policy points to. Sorted. */
  listPersonIds(): Promise<string[]>;

  // Demonstration persons (evaluator mode, `Person.demo`).
  /** The demo person one of whose access hashes is `accessHash`, active or not (the caller checks `demo.active`). */
  findDemoPersonByAccessHash(accessHash: string): Promise<Person | undefined>;
  /** Ids of the active demo persons. Sorted. */
  listActiveDemoPersonIds(): Promise<string[]>;
  /** The active demo person whose owner is this phone, in any spelling (compared by `phoneKey`). */
  findActiveDemoPersonByOwnerPhone(phone: string): Promise<Person | undefined>;
  /**
   * Adds an access hash (once) to an active demo person. False if the person is not an active demo person.
   * Throws DuplicateKeyError if another person already has that hash.
   */
  addDemoAccessHash(personId: string, accessHash: string): Promise<boolean>;
  /** Moves `demo.last_used_at` forward to `at` (never back). No-op unless the person is an active demo person. */
  touchDemoPerson(personId: string, at: Date): Promise<void>;
  /**
   * THE teardown of the incident side: removing an evaluator's demo person (leaving, expiry, admin clean-up) goes
   * through `Onboarding.retire`, which deactivates first, erases the other modules, then calls this (`Onboarding.finishRetire` does the last two again for one already inactive). In a crash-safe order: anonymise the caregivers only this person has, delete its alert data
   * (`deletePersonData`), then erase the evaluator's fields and deactivate it (`deactivateDemoPerson`). It
   * also finishes the job on a demo person that is already inactive, so a retry after a crash completes it.
   * Never touches a person that is not a demo person. Returns true if the person was an active demo person.
   */
  retireDemoPerson(personId: string, at: Date): Promise<boolean>;
  /**
   * Part of `retireDemoPerson`. Called alone only by `Onboarding.retire`, before anything is erased, so the access
   * code opens nothing while the erase runs (`retireDemoPerson` then finishes the job). Anonymises the caregivers linked to this person and to no
   * other person (name "Avaliador removido", empty phone) FIRST, then in one atomic update erases the
   * evaluator's fields (`phone`, `address`, `demo.owner_phone_key` → "") and marks it inactive at `at`. The
   * access hashes stay, so an old code is recognised as expired. On an already inactive demo person it still
   * anonymises and erases (keeping the first `deactivated_at`). Returns true only if the person was active.
   */
  deactivateDemoPerson(personId: string, at: Date): Promise<boolean>;
  /** Active demo persons whose `demo.last_used_at` is before `before`. Sorted by id. */
  listDemoPersonsIdleSince(before: Date): Promise<Person[]>;
  /**
   * Ids of the inactive demo persons whose `demo.deactivated_at` is at or after `since`. Sorted. The expiry sweep
   * erases them again (rows an analysis still in flight wrote after the leave, an erase a crash left half done).
   */
  listInactiveDemoPersonIdsSince(since: Date): Promise<string[]>;
  /**
   * Part of `retireDemoPerson`; call that instead. Deletes the person's alert data: incidents, wristbands (and
   * their recorded events), memberships and the escalation policy. The person and caregiver records stay.
   */
  deletePersonData(personId: string): Promise<void>;

  upsertCaregiver(caregiver: Caregiver): Promise<void>;
  getCaregiver(caregiverId: string): Promise<Caregiver | undefined>;

  upsertMembership(membership: Membership): Promise<void>;
  listMemberships(personId: string): Promise<Membership[]>;
  /** Removes the link between the person and the caregiver; the caregiver record stays. Returns false if there was none. */
  deleteMembership(personId: string, caregiverId: string): Promise<boolean>;

  upsertDevice(device: Device): Promise<void>;
  getDevice(deviceId: string): Promise<Device | undefined>;
  listDevicesByPerson(personId: string): Promise<Device[]>;
  /** Merges the given fields into the device. Returns the updated device, or undefined if unknown. */
  updateDeviceStatus(deviceId: string, patch: DeviceStatusPatch): Promise<Device | undefined>;

  upsertPolicy(policy: EscalationPolicy): Promise<void>;
  getPolicy(personId: string): Promise<EscalationPolicy | undefined>;

  /**
   * When a phone last wrote to our WhatsApp number (keyed by `phoneKey`). Meta lets free-form and interactive
   * messages through only within 24 h of that. A later call with an older time never moves it back.
   */
  recordWhatsAppInbound(phoneKey: string, at: Date): Promise<void>;
  lastWhatsAppInbound(phoneKey: string): Promise<Date | undefined>;

  /** Returns true if this (device_id, event_id) is new, false if it was already recorded. */
  recordDeviceEvent(record: DeviceEventRecord): Promise<boolean>;
  /** Removes the record, so a resend of the event is treated as new again. No-op if absent. */
  forgetDeviceEvent(deviceId: string, eventId: string): Promise<void>;

  /** Throws DuplicateKeyError if an incident with the same `key` exists. */
  createIncident(draft: NewIncident): Promise<Incident>;
  getIncident(id: string): Promise<Incident | undefined>;
  getIncidentByKey(key: string): Promise<Incident | undefined>;
  /** The most recently opened incident of the device that is not in a final status. */
  findLatestNonFinalByDevice(deviceId: string): Promise<Incident | undefined>;
  findNonFinalByPerson(personId: string): Promise<Incident[]>;
  /** Newest first (by opened_at). */
  listIncidentsByPerson(personId: string, options?: ListIncidentsOptions): Promise<Incident[]>;
  /** Incidents with status "escalating" whose escalation.next_due_at is at or before `now`. */
  listDueEscalations(now: Date): Promise<Incident[]>;
  /**
   * Incidents with status "escalating" that have no escalation and no "samu_guidance" entry:
   * the escalation never started (for example the start effect failed). The conductor restarts them.
   */
  listEscalatingWithoutEscalation(): Promise<Incident[]>;

  /**
   * Optimistic concurrency. Stores `next` only if the stored incident still has
   * version `next.version`; the stored copy gets `version + 1` and is returned.
   * Returns undefined when the versions differ (someone else changed it first).
   */
  replaceIncident(next: Incident): Promise<Incident | undefined>;
}
