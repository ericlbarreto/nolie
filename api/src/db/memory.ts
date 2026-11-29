import { randomUUID } from "node:crypto";
import {
  DuplicateKeyError,
  type DeviceEventRecord,
  type DeviceStatusPatch,
  type ListIncidentsOptions,
  type Repository,
  WHATSAPP_INBOUND_TTL_S,
} from "./repository.js";
import { phoneKey } from "../agent/channels/whatsapp/phone.js";
import {
  isFinal,
  REMOVED_EVALUATOR_NAME,
  type Caregiver,
  type Device,
  type EscalationPolicy,
  type Incident,
  type Membership,
  type NewIncident,
  type Person,
} from "./types.js";

/** Values are cloned on the way in and out, so callers can never change stored data by accident. */
const copy = <T>(value: T): T => structuredClone(value);

/** The in-memory twin of the MongoDB repository: same behaviour, no database. */
export class InMemoryRepository implements Repository {
  private readonly whatsappInbound = new Map<string, Date>();
  private people = new Map<string, Person>();
  private caregivers = new Map<string, Caregiver>();
  private memberships = new Map<string, Membership>();
  private devices = new Map<string, Device>();
  private policies = new Map<string, EscalationPolicy>();
  private events = new Set<string>();
  private incidents = new Map<string, Incident>();

  async upsertPerson(person: Person): Promise<void> {
    // Mirrors the unique indexes of MongoDB: one active demo person per owner phone, an access hash in one person only.
    const demo = person.demo;
    for (const other of this.people.values()) {
      if (!demo || other.person_id === person.person_id || !other.demo) continue;
      if (demo.active && other.demo.active && other.demo.owner_phone_key === demo.owner_phone_key) {
        throw new DuplicateKeyError(`demo.owner_phone_key:${demo.owner_phone_key}`);
      }
      if (demo.access_hashes.some((h) => other.demo!.access_hashes.includes(h))) throw new DuplicateKeyError("demo.access_hashes");
    }
    this.people.set(person.person_id, copy(person));
  }

  async getPerson(personId: string): Promise<Person | undefined> {
    return copyOrUndefined(this.people.get(personId));
  }

  async setPersonAddress(personId: string, address: string): Promise<boolean> {
    const person = this.people.get(personId);
    if (!person || person.demo?.active === false) return false;
    person.address = address;
    return true;
  }

  async listPersonIds(): Promise<string[]> {
    const ids = new Set([...this.people.keys(), ...[...this.memberships.values()].map((m) => m.person_id), ...this.policies.keys()]);
    return [...ids].sort();
  }

  async findDemoPersonByAccessHash(accessHash: string): Promise<Person | undefined> {
    return copyOrUndefined([...this.people.values()].find((p) => p.demo?.access_hashes.includes(accessHash)));
  }

  async listActiveDemoPersonIds(): Promise<string[]> {
    return this.activeDemoPeople().map((p) => p.person_id);
  }

  async findActiveDemoPersonByOwnerPhone(phone: string): Promise<Person | undefined> {
    const key = phoneKey(phone);
    return copyOrUndefined(this.activeDemoPeople().find((p) => p.demo!.owner_phone_key === key));
  }

  async addDemoAccessHash(personId: string, accessHash: string): Promise<boolean> {
    const demo = this.people.get(personId)?.demo;
    if (!demo?.active) return false;
    for (const other of this.people.values()) {
      if (other.person_id !== personId && other.demo?.access_hashes.includes(accessHash)) throw new DuplicateKeyError("demo.access_hashes");
    }
    if (!demo.access_hashes.includes(accessHash)) demo.access_hashes.push(accessHash);
    return true;
  }

  async touchDemoPerson(personId: string, at: Date): Promise<void> {
    const demo = this.people.get(personId)?.demo;
    if (demo?.active && demo.last_used_at < at) demo.last_used_at = new Date(at);
  }

  async retireDemoPerson(personId: string, at: Date): Promise<boolean> {
    if (!this.people.get(personId)?.demo) return false;
    this.anonymiseOwnCaregivers(personId);
    await this.deletePersonData(personId);
    return this.deactivateDemoPerson(personId, at);
  }

  async deactivateDemoPerson(personId: string, at: Date): Promise<boolean> {
    const person = this.people.get(personId);
    const demo = person?.demo;
    if (!person || !demo) return false;
    this.anonymiseOwnCaregivers(personId);
    const wasActive = demo.active;
    delete person.phone;
    delete person.address;
    demo.owner_phone_key = "";
    if (wasActive) {
      demo.active = false;
      demo.deactivated_at = new Date(at);
    }
    return wasActive;
  }

  /** The caregivers linked to this person and to no other one lose their name and phone. */
  private anonymiseOwnCaregivers(personId: string): void {
    const mine = [...this.memberships.values()].filter((m) => m.person_id === personId).map((m) => m.caregiver_id);
    for (const caregiverId of mine) {
      const elsewhere = [...this.memberships.values()].some((m) => m.caregiver_id === caregiverId && m.person_id !== personId);
      const caregiver = this.caregivers.get(caregiverId);
      if (!elsewhere && caregiver) {
        caregiver.name = REMOVED_EVALUATOR_NAME;
        caregiver.phone = "";
      }
    }
  }

  async listDemoPersonsIdleSince(before: Date): Promise<Person[]> {
    return this.activeDemoPeople().filter((p) => p.demo!.last_used_at < before).map(copy);
  }

  async listInactiveDemoPersonIdsSince(since: Date): Promise<string[]> {
    return [...this.people.values()]
      .filter((p) => p.demo?.active === false && !!p.demo.deactivated_at && p.demo.deactivated_at >= since)
      .map((p) => p.person_id)
      .sort();
  }

  async deletePersonData(personId: string): Promise<void> {
    for (const [id, incident] of this.incidents) if (incident.person_id === personId) this.incidents.delete(id);
    for (const [id, device] of this.devices) {
      if (device.person_id !== personId) continue;
      this.devices.delete(id);
      for (const event of this.events) if (event.startsWith(`${id}:`)) this.events.delete(event);
    }
    for (const [id, membership] of this.memberships) if (membership.person_id === personId) this.memberships.delete(id);
    this.policies.delete(personId);
  }

  /** Not copied: internal use only. Sorted by id. */
  private activeDemoPeople(): Person[] {
    return [...this.people.values()].filter((p) => p.demo?.active).sort((a, b) => (a.person_id < b.person_id ? -1 : a.person_id > b.person_id ? 1 : 0));
  }

  async upsertCaregiver(caregiver: Caregiver): Promise<void> {
    this.caregivers.set(caregiver.caregiver_id, copy(caregiver));
  }

  async getCaregiver(caregiverId: string): Promise<Caregiver | undefined> {
    return copyOrUndefined(this.caregivers.get(caregiverId));
  }

  async upsertMembership(membership: Membership): Promise<void> {
    this.memberships.set(`${membership.person_id}:${membership.caregiver_id}`, copy(membership));
  }

  async listMemberships(personId: string): Promise<Membership[]> {
    return [...this.memberships.values()].filter((m) => m.person_id === personId).map(copy);
  }

  async deleteMembership(personId: string, caregiverId: string): Promise<boolean> {
    return this.memberships.delete(`${personId}:${caregiverId}`);
  }

  async upsertDevice(device: Device): Promise<void> {
    this.devices.set(device.device_id, copy(device));
  }

  async getDevice(deviceId: string): Promise<Device | undefined> {
    return copyOrUndefined(this.devices.get(deviceId));
  }

  async listDevicesByPerson(personId: string): Promise<Device[]> {
    return [...this.devices.values()].filter((d) => d.person_id === personId).map(copy);
  }

  async updateDeviceStatus(deviceId: string, patch: DeviceStatusPatch): Promise<Device | undefined> {
    const device = this.devices.get(deviceId);
    if (!device) return undefined;
    for (const [field, value] of Object.entries(patch)) {
      if (value !== undefined) (device as unknown as Record<string, unknown>)[field] = value;
    }
    return copy(device);
  }

  async upsertPolicy(policy: EscalationPolicy): Promise<void> {
    this.policies.set(policy.person_id, copy(policy));
  }

  async getPolicy(personId: string): Promise<EscalationPolicy | undefined> {
    return copyOrUndefined(this.policies.get(personId));
  }

  async recordWhatsAppInbound(phoneKey: string, at: Date): Promise<void> {
    const last = this.whatsappInbound.get(phoneKey);
    if (!last || last < at) this.whatsappInbound.set(phoneKey, new Date(at));
    // Bounded like the Mongo TTL index: what is older than 48 h is of no use for the 24 h window.
    const oldest = at.getTime() - WHATSAPP_INBOUND_TTL_S * 1000;
    for (const [key, time] of this.whatsappInbound) if (time.getTime() < oldest) this.whatsappInbound.delete(key);
  }

  async lastWhatsAppInbound(phoneKey: string): Promise<Date | undefined> {
    const last = this.whatsappInbound.get(phoneKey);
    return last ? new Date(last) : undefined;
  }

  async recordDeviceEvent(record: DeviceEventRecord): Promise<boolean> {
    const id = `${record.device_id}:${record.event_id}`;
    if (this.events.has(id)) return false;
    this.events.add(id);
    return true;
  }

  async forgetDeviceEvent(deviceId: string, eventId: string): Promise<void> {
    this.events.delete(`${deviceId}:${eventId}`);
  }

  async createIncident(draft: NewIncident): Promise<Incident> {
    for (const existing of this.incidents.values()) {
      if (existing.key === draft.key) throw new DuplicateKeyError(draft.key);
    }
    const incident: Incident = { ...copy(draft), id: randomUUID(), version: 0 };
    this.incidents.set(incident.id, incident);
    return copy(incident);
  }

  async getIncident(id: string): Promise<Incident | undefined> {
    return copyOrUndefined(this.incidents.get(id));
  }

  async getIncidentByKey(key: string): Promise<Incident | undefined> {
    for (const incident of this.incidents.values()) {
      if (incident.key === key) return copy(incident);
    }
    return undefined;
  }

  async findLatestNonFinalByDevice(deviceId: string): Promise<Incident | undefined> {
    const open = [...this.incidents.values()]
      .filter((i) => i.device_id === deviceId && !isFinal(i.status))
      .sort(newestFirst);
    return copyOrUndefined(open[0]);
  }

  async findNonFinalByPerson(personId: string): Promise<Incident[]> {
    return [...this.incidents.values()]
      .filter((i) => i.person_id === personId && !isFinal(i.status))
      .sort(newestFirst)
      .map(copy);
  }

  async listIncidentsByPerson(
    personId: string,
    options: ListIncidentsOptions = {},
  ): Promise<Incident[]> {
    const { status = "all", limit = 50 } = options;
    return [...this.incidents.values()]
      .filter((i) => i.person_id === personId)
      .filter((i) => status === "all" || !isFinal(i.status))
      .sort(newestFirst)
      .slice(0, limit)
      .map(copy);
  }

  async listDueEscalations(now: Date): Promise<Incident[]> {
    return [...this.incidents.values()]
      .filter((i) => i.status === "escalating")
      .filter((i) => i.escalation?.next_due_at && i.escalation.next_due_at.getTime() <= now.getTime())
      .map(copy);
  }

  async listEscalatingWithoutEscalation(): Promise<Incident[]> {
    return [...this.incidents.values()]
      .filter((i) => i.status === "escalating" && !i.escalation)
      .filter((i) => !i.timeline.some((t) => t.kind === "samu_guidance"))
      .map(copy);
  }

  async replaceIncident(next: Incident): Promise<Incident | undefined> {
    const stored = this.incidents.get(next.id);
    if (!stored || stored.version !== next.version) return undefined;
    const updated: Incident = { ...copy(next), version: next.version + 1 };
    this.incidents.set(updated.id, updated);
    return copy(updated);
  }
}

function copyOrUndefined<T>(value: T | undefined): T | undefined {
  return value === undefined ? undefined : copy(value);
}

function newestFirst(a: Incident, b: Incident): number {
  return b.opened_at.getTime() - a.opened_at.getTime();
}
