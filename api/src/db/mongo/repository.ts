import { randomUUID } from "node:crypto";
import {
  DuplicateKeyError,
  type DeviceEventRecord,
  type DeviceStatusPatch,
  type ListIncidentsOptions,
  type Repository,
} from "../repository.js";
import type {
  Caregiver,
  Device,
  EscalationPolicy,
  Incident,
  Membership,
  NewIncident,
  Person,
} from "../types.js";
import { REMOVED_EVALUATOR_NAME } from "../types.js";
import { phoneKey } from "../../agent/channels/whatsapp/phone.js";
import {
  CaregiverModel,
  DeviceEventModel,
  DeviceModel,
  IncidentModel,
  MembershipModel,
  PersonModel,
  PolicyModel,
  WhatsAppInboundModel,
} from "./models.js";

const FINAL = ["resolved", "dismissed", "cancelled"];

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: number }).code === 11000;
}

/** The unique index (dotted field) a duplicate-key error is about, from the driver's `keyPattern`. */
function duplicateKeyField(error: unknown): string | undefined {
  if (!isDuplicateKey(error)) return undefined;
  return Object.keys((error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {})[0];
}

/** Turns a lean Mongo document into the domain object: `_id` becomes the business id field. */
function fromDoc<T>(doc: Record<string, any> | null | undefined, idField: string): T | undefined {
  if (!doc) return undefined;
  const { _id, ...rest } = doc;
  return { [idField]: _id, ...rest } as T;
}

function toDoc(value: object, id: string): Record<string, unknown> {
  return { _id: id, ...value };
}

function incidentFromDoc(doc: Record<string, any> | null | undefined): Incident | undefined {
  return fromDoc<Incident>(doc, "id");
}

/** MongoDB implementation. Connect with mongoose.connect(uri, { ignoreUndefined: true }) first. */
export class MongoRepository implements Repository {
  async upsertPerson(person: Person): Promise<void> {
    try {
      await PersonModel.replaceOne({ _id: person.person_id }, toDoc(withoutField(person, "person_id"), person.person_id), { upsert: true });
    } catch (error) {
      const field = duplicateKeyField(error);
      if (field === "demo.owner_phone_key") throw new DuplicateKeyError(`demo.owner_phone_key:${person.demo?.owner_phone_key ?? ""}`);
      if (field === "demo.access_hashes") throw new DuplicateKeyError("demo.access_hashes");
      throw error;
    }
  }

  async getPerson(personId: string): Promise<Person | undefined> {
    return fromDoc<Person>(await PersonModel.findById(personId).lean(), "person_id");
  }

  async setPersonAddress(personId: string, address: string): Promise<boolean> {
    // A regular person has no `demo`, which `$ne: false` matches; a retired demo person does not match.
    return (await PersonModel.updateOne({ _id: personId, "demo.active": { $ne: false } }, { $set: { address } })).matchedCount === 1;
  }

  async listPersonIds(): Promise<string[]> {
    const [people, members, policies] = await Promise.all([
      PersonModel.distinct("_id"),
      MembershipModel.distinct("person_id"),
      PolicyModel.distinct("_id"),
    ]);
    return [...new Set([...people, ...members, ...policies].map(String))].sort();
  }

  async findDemoPersonByAccessHash(accessHash: string): Promise<Person | undefined> {
    return fromDoc<Person>(await PersonModel.findOne({ "demo.access_hashes": accessHash }).lean(), "person_id");
  }

  async listActiveDemoPersonIds(): Promise<string[]> {
    const docs = await PersonModel.find({ "demo.active": true }, { _id: 1 }).sort({ _id: 1 }).lean();
    return docs.map((doc: Record<string, any>) => String(doc._id));
  }

  async findActiveDemoPersonByOwnerPhone(phone: string): Promise<Person | undefined> {
    const doc = await PersonModel.findOne({ "demo.owner_phone_key": phoneKey(phone), "demo.active": true }).lean();
    return fromDoc<Person>(doc, "person_id");
  }

  async addDemoAccessHash(personId: string, accessHash: string): Promise<boolean> {
    try {
      const result = await PersonModel.updateOne({ _id: personId, "demo.active": true }, { $addToSet: { "demo.access_hashes": accessHash } });
      return result.matchedCount === 1;
    } catch (error) {
      if (duplicateKeyField(error) === "demo.access_hashes") throw new DuplicateKeyError("demo.access_hashes");
      throw error;
    }
  }

  async touchDemoPerson(personId: string, at: Date): Promise<void> {
    // The filter keeps a regular person regular ($max on a missing `demo` would create it) and leaves retired ones alone.
    await PersonModel.updateOne({ _id: personId, "demo.active": true }, { $max: { "demo.last_used_at": at } });
  }

  async retireDemoPerson(personId: string, at: Date): Promise<boolean> {
    if (!(await PersonModel.exists({ _id: personId, demo: { $exists: true } }))) return false;
    await this.anonymiseOwnCaregivers(personId);
    await this.deletePersonData(personId);
    return this.deactivateDemoPerson(personId, at);
  }

  async deactivateDemoPerson(personId: string, at: Date): Promise<boolean> {
    if (!(await PersonModel.exists({ _id: personId, demo: { $exists: true } }))) return false;
    await this.anonymiseOwnCaregivers(personId);
    // Erasing and deactivating in ONE update of the document, so they can never be half done.
    const erase = { $unset: { phone: 1, address: 1 }, $set: { "demo.owner_phone_key": "" } };
    const flipped = await PersonModel.updateOne(
      { _id: personId, "demo.active": true },
      { ...erase, $set: { ...erase.$set, "demo.active": false, "demo.deactivated_at": at } },
    );
    if (flipped.matchedCount === 1) return true;
    await PersonModel.updateOne({ _id: personId, demo: { $exists: true } }, erase);
    return false;
  }

  /** The caregivers linked to this person and to no other one lose their name and phone. */
  private async anonymiseOwnCaregivers(personId: string): Promise<void> {
    const mine = (await MembershipModel.distinct("caregiver_id", { person_id: personId })).map(String);
    if (!mine.length) return;
    const elsewhere = new Set(
      (await MembershipModel.distinct("caregiver_id", { caregiver_id: { $in: mine }, person_id: { $ne: personId } })).map(String),
    );
    const only = mine.filter((id) => !elsewhere.has(id));
    if (only.length) await CaregiverModel.updateMany({ _id: { $in: only } }, { $set: { name: REMOVED_EVALUATOR_NAME, phone: "" } });
  }

  async listDemoPersonsIdleSince(before: Date): Promise<Person[]> {
    const docs = await PersonModel.find({ "demo.active": true, "demo.last_used_at": { $lt: before } }).sort({ _id: 1 }).lean();
    return docs.map((doc: Record<string, any>) => fromDoc<Person>(doc, "person_id")!);
  }

  async listInactiveDemoPersonIdsSince(since: Date): Promise<string[]> {
    const docs = await PersonModel.find({ "demo.active": false, "demo.deactivated_at": { $gte: since } }, { _id: 1 }).sort({ _id: 1 }).lean();
    return docs.map((doc: Record<string, any>) => String(doc._id));
  }

  async deletePersonData(personId: string): Promise<void> {
    const deviceIds = (await DeviceModel.distinct("_id", { person_id: personId })).map(String);
    await Promise.all([
      IncidentModel.deleteMany({ person_id: personId }),
      DeviceModel.deleteMany({ person_id: personId }),
      deviceIds.length ? DeviceEventModel.deleteMany({ device_id: { $in: deviceIds } }) : Promise.resolve(),
      MembershipModel.deleteMany({ person_id: personId }),
      PolicyModel.deleteOne({ _id: personId }),
    ]);
  }

  async upsertCaregiver(caregiver: Caregiver): Promise<void> {
    await CaregiverModel.replaceOne({ _id: caregiver.caregiver_id }, toDoc(withoutField(caregiver, "caregiver_id"), caregiver.caregiver_id), { upsert: true });
  }

  async getCaregiver(caregiverId: string): Promise<Caregiver | undefined> {
    return fromDoc<Caregiver>(await CaregiverModel.findById(caregiverId).lean(), "caregiver_id");
  }

  async upsertMembership(membership: Membership): Promise<void> {
    const id = `${membership.person_id}:${membership.caregiver_id}`;
    await MembershipModel.replaceOne({ _id: id }, toDoc(membership, id), { upsert: true });
  }

  async listMemberships(personId: string): Promise<Membership[]> {
    const docs = await MembershipModel.find({ person_id: personId }).lean();
    return docs.map((doc: Record<string, any>) => {
      const { _id, ...rest } = doc;
      return rest as Membership;
    });
  }

  async deleteMembership(personId: string, caregiverId: string): Promise<boolean> {
    return (await MembershipModel.deleteOne({ _id: `${personId}:${caregiverId}` })).deletedCount === 1;
  }

  async upsertDevice(device: Device): Promise<void> {
    await DeviceModel.replaceOne({ _id: device.device_id }, toDoc(withoutField(device, "device_id"), device.device_id), { upsert: true });
  }

  async getDevice(deviceId: string): Promise<Device | undefined> {
    return fromDoc<Device>(await DeviceModel.findById(deviceId).lean(), "device_id");
  }

  async listDevicesByPerson(personId: string): Promise<Device[]> {
    const docs = await DeviceModel.find({ person_id: personId }).lean();
    return docs.map((doc: Record<string, any>) => fromDoc<Device>(doc, "device_id")!);
  }

  async updateDeviceStatus(deviceId: string, patch: DeviceStatusPatch): Promise<Device | undefined> {
    const fields = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    const doc = await DeviceModel.findOneAndUpdate({ _id: deviceId }, { $set: fields }, { returnDocument: "after", lean: true });
    return fromDoc<Device>(doc, "device_id");
  }

  async upsertPolicy(policy: EscalationPolicy): Promise<void> {
    await PolicyModel.replaceOne({ _id: policy.person_id }, toDoc(withoutField(policy, "person_id"), policy.person_id), { upsert: true });
  }

  async getPolicy(personId: string): Promise<EscalationPolicy | undefined> {
    return fromDoc<EscalationPolicy>(await PolicyModel.findById(personId).lean(), "person_id");
  }

  async recordWhatsAppInbound(phoneKey: string, at: Date): Promise<void> {
    // $max keeps the latest time, so an older, late delivery never moves it back.
    await WhatsAppInboundModel.updateOne({ _id: phoneKey }, { $max: { last_at: at } }, { upsert: true });
  }

  async lastWhatsAppInbound(phoneKey: string): Promise<Date | undefined> {
    const doc = (await WhatsAppInboundModel.findById(phoneKey).lean()) as { last_at?: Date } | null;
    return doc?.last_at ?? undefined;
  }

  async recordDeviceEvent(record: DeviceEventRecord): Promise<boolean> {
    try {
      await DeviceEventModel.create(record);
      return true;
    } catch (error) {
      if (isDuplicateKey(error)) return false;
      throw error;
    }
  }

  async forgetDeviceEvent(deviceId: string, eventId: string): Promise<void> {
    await DeviceEventModel.deleteOne({ device_id: deviceId, event_id: eventId });
  }

  async createIncident(draft: NewIncident): Promise<Incident> {
    try {
      const created = await IncidentModel.create({ ...draft, _id: randomUUID(), version: 0 });
      return incidentFromDoc(created.toObject())!;
    } catch (error) {
      if (isDuplicateKey(error)) throw new DuplicateKeyError(draft.key);
      throw error;
    }
  }

  async getIncident(id: string): Promise<Incident | undefined> {
    return incidentFromDoc(await IncidentModel.findById(id).lean());
  }

  async getIncidentByKey(key: string): Promise<Incident | undefined> {
    return incidentFromDoc(await IncidentModel.findOne({ key }).lean());
  }

  async findLatestNonFinalByDevice(deviceId: string): Promise<Incident | undefined> {
    const doc = await IncidentModel.findOne({ device_id: deviceId, status: { $nin: FINAL } })
      .sort({ opened_at: -1 })
      .lean();
    return incidentFromDoc(doc);
  }

  async findNonFinalByPerson(personId: string): Promise<Incident[]> {
    const docs = await IncidentModel.find({ person_id: personId, status: { $nin: FINAL } })
      .sort({ opened_at: -1 })
      .lean();
    return docs.map((doc: Record<string, any>) => incidentFromDoc(doc)!);
  }

  async listIncidentsByPerson(personId: string, options: ListIncidentsOptions = {}): Promise<Incident[]> {
    const { status = "all", limit = 50 } = options;
    const filter: Record<string, unknown> = { person_id: personId };
    if (status === "open") filter.status = { $nin: FINAL };
    const docs = await IncidentModel.find(filter).sort({ opened_at: -1 }).limit(limit).lean();
    return docs.map((doc: Record<string, any>) => incidentFromDoc(doc)!);
  }

  async listDueEscalations(now: Date): Promise<Incident[]> {
    const docs = await IncidentModel.find({
      status: "escalating",
      "escalation.next_due_at": { $lte: now },
    }).lean();
    return docs.map((doc: Record<string, any>) => incidentFromDoc(doc)!);
  }

  async listEscalatingWithoutEscalation(): Promise<Incident[]> {
    const docs = await IncidentModel.find({
      status: "escalating",
      escalation: { $exists: false },
      timeline: { $not: { $elemMatch: { kind: "samu_guidance" } } },
    }).lean();
    return docs.map((doc: Record<string, any>) => incidentFromDoc(doc)!);
  }

  async replaceIncident(next: Incident): Promise<Incident | undefined> {
    const { id, ...fields } = next;
    // Whole-document replacement (not $set), so optional fields omitted from `next` are removed.
    const doc = await IncidentModel.findOneAndReplace(
      { _id: id, version: next.version },
      { ...fields, version: next.version + 1 },
      { returnDocument: "after", lean: true },
    );
    return incidentFromDoc(doc);
  }
}

function withoutField<T extends object>(value: T, field: string): Record<string, unknown> {
  const { [field]: _removed, ...rest } = value as Record<string, unknown>;
  return rest;
}
