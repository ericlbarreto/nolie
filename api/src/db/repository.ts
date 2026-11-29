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
  upsertPerson(person: Person): Promise<void>;
  getPerson(personId: string): Promise<Person | undefined>;
  /** Every person id known to the database: people, plus anyone a membership or a policy points to. Sorted. */
  listPersonIds(): Promise<string[]>;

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
