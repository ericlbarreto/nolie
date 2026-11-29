import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DuplicateKeyError, type Repository } from "../../src/db/repository.js";
import type { DemoInfo, Device, EscalationPolicy, Membership, Person } from "../../src/db/types.js";
import { phoneKey } from "../../src/agent/channels/whatsapp/phone.js";
import { draftIncident } from "../helpers/incidents.js";

export interface RepositoryHandle {
  repo: Repository;
  cleanup?: () => Promise<void>;
}

const device: Device = {
  device_id: "wristband-001",
  person_id: "person_seu_jose",
  token_hash: "hash",
};

const policy: EscalationPolicy = {
  person_id: "person_seu_jose",
  triage_wait_s: 30,
  failure_retry_s: 10,
  samu_guidance_after_s: 120,
  steps: [{ order: 1, caregiver_id: "cg_maria", channel: "whatsapp_message", wait_s: 120 }],
};

const T0 = new Date("2026-11-29T12:00:00.000Z");
const hoursLater = (h: number): Date => new Date(T0.getTime() + h * 3_600_000);

/** A demonstration person (an evaluator's own Seu José). Override only what the test cares about. */
function demoPerson(id: string, ownerPhone: string, demo: Partial<DemoInfo> = {}): Person {
  return {
    person_id: id,
    display_name: "Seu José",
    demo: { access_hashes: [`hash-${id}`], owner_phone_key: phoneKey(ownerPhone), created_at: T0, last_used_at: T0, active: true, ...demo },
  };
}

const member = (personId: string, caregiverId: string): Membership => ({
  person_id: personId,
  caregiver_id: caregiverId,
  label: "filha",
  kind: "family",
  role: "owner",
  channels: ["whatsapp_message"],
  accepts_ai_calls: false,
});

/** The behaviour every Repository implementation must have. */
export function repositoryContract(name: string, make: () => Promise<RepositoryHandle>): void {
  describe(`Repository contract: ${name}`, () => {
    let repo: Repository;
    let cleanup: (() => Promise<void>) | undefined;

    beforeEach(async () => {
      const handle = await make();
      repo = handle.repo;
      cleanup = handle.cleanup;
    });

    afterEach(async () => {
      await cleanup?.();
    });

    it("stores and reads people and caregivers", async () => {
      await repo.upsertPerson({ person_id: "p1", display_name: "Seu José", age: 78 });
      await repo.upsertCaregiver({ caregiver_id: "cg1", name: "Maria", phone: "+55 00 00000-0001" });
      expect(await repo.getPerson("p1")).toMatchObject({ display_name: "Seu José", age: 78 });
      expect(await repo.getCaregiver("cg1")).toMatchObject({ name: "Maria" });
      expect(await repo.getPerson("nope")).toBeUndefined();
    });

    it("upserts replace the previous value", async () => {
      await repo.upsertPerson({ person_id: "p1", display_name: "Antes" });
      await repo.upsertPerson({ person_id: "p1", display_name: "Depois" });
      expect((await repo.getPerson("p1"))?.display_name).toBe("Depois");
    });

    it("lists every person id, including ones only a membership or a policy points to", async () => {
      await repo.upsertPerson({ person_id: "p2", display_name: "B" });
      await repo.upsertPerson({ person_id: "p1", display_name: "A" });
      await repo.upsertMembership({ person_id: "p3", caregiver_id: "cg1", label: "x", kind: "family", role: "owner", channels: [], accepts_ai_calls: false });
      await repo.upsertPolicy({ person_id: "p4", triage_wait_s: 20, failure_retry_s: 10, samu_guidance_after_s: 120, steps: [] });
      await repo.upsertMembership({ person_id: "p1", caregiver_id: "cg2", label: "y", kind: "family", role: "owner", channels: [], accepts_ai_calls: false });
      expect(await repo.listPersonIds()).toEqual(["p1", "p2", "p3", "p4"]);
    });

    it("lists the memberships of one person", async () => {
      const base: Membership = {
        person_id: "p1",
        caregiver_id: "cg1",
        label: "filha",
        kind: "family",
        role: "owner",
        channels: ["whatsapp_message"],
        accepts_ai_calls: false,
      };
      await repo.upsertMembership(base);
      await repo.upsertMembership({ ...base, caregiver_id: "cg2", label: "vizinho", kind: "neighbor" });
      await repo.upsertMembership({ ...base, person_id: "p2" });
      const list = await repo.listMemberships("p1");
      expect(list.map((m) => m.caregiver_id).sort()).toEqual(["cg1", "cg2"]);
    });

    it("deleteMembership removes only the link", async () => {
      const base: Membership = {
        person_id: "p1",
        caregiver_id: "cg1",
        label: "filha",
        kind: "family",
        role: "caregiver",
        channels: ["whatsapp_message"],
        accepts_ai_calls: false,
        created_at: new Date("2026-11-28T12:00:00.000Z"),
        consented_at: new Date("2026-11-28T12:00:00.000Z"),
        consented_by: "app",
      };
      await repo.upsertCaregiver({ caregiver_id: "cg1", name: "Maria", phone: "+5581999990001" });
      await repo.upsertMembership(base);
      await repo.upsertMembership({ ...base, person_id: "p2" });
      expect((await repo.listMemberships("p1"))[0]).toMatchObject({ created_at: base.created_at, consented_by: "app" });
      expect(await repo.deleteMembership("p1", "cg1")).toBe(true);
      expect(await repo.deleteMembership("p1", "cg1")).toBe(false);
      expect(await repo.listMemberships("p1")).toEqual([]);
      expect(await repo.listMemberships("p2")).toHaveLength(1);
      expect(await repo.getCaregiver("cg1")).toMatchObject({ name: "Maria" });
    });

    it("merges device status patches and keeps other fields", async () => {
      await repo.upsertDevice(device);
      const seen = new Date("2026-11-19T12:00:00.000Z");
      const updated = await repo.updateDeviceStatus("wristband-001", { last_seen_at: seen, battery: 78 });
      expect(updated).toMatchObject({ battery: 78, person_id: "person_seu_jose" });
      expect(updated?.last_seen_at).toEqual(seen);
      const again = await repo.updateDeviceStatus("wristband-001", { wifi_rssi: -60 });
      expect(again).toMatchObject({ battery: 78, wifi_rssi: -60 });
      expect(await repo.updateDeviceStatus("unknown", { battery: 1 })).toBeUndefined();
    });

    it("lists the devices of one person", async () => {
      await repo.upsertDevice(device);
      await repo.upsertDevice({ ...device, device_id: "wristband-002" });
      await repo.upsertDevice({ ...device, device_id: "wristband-003", person_id: "other" });
      const list = await repo.listDevicesByPerson("person_seu_jose");
      expect(list.map((d) => d.device_id).sort()).toEqual(["wristband-001", "wristband-002"]);
    });

    it("stores and reads an escalation policy", async () => {
      await repo.upsertPolicy(policy);
      expect(await repo.getPolicy("person_seu_jose")).toEqual(policy);
      expect(await repo.getPolicy("nope")).toBeUndefined();
    });

    it("records each device event once", async () => {
      const record = {
        device_id: "wristband-001",
        event_id: "boot1-1",
        type: "fall_detected",
        received_at: new Date(),
        payload: { impact_g: 8.9 },
      };
      expect(await repo.recordDeviceEvent(record)).toBe(true);
      expect(await repo.recordDeviceEvent(record)).toBe(false);
      expect(await repo.recordDeviceEvent({ ...record, event_id: "boot1-2" })).toBe(true);
      expect(await repo.recordDeviceEvent({ ...record, device_id: "other" })).toBe(true);
    });

    it("forgets a device event so it can be recorded again", async () => {
      const record = {
        device_id: "wristband-001",
        event_id: "boot1-1",
        type: "fall_detected",
        received_at: new Date(),
        payload: { impact_g: 8.9 },
      };
      expect(await repo.recordDeviceEvent(record)).toBe(true);
      await repo.forgetDeviceEvent(record.device_id, record.event_id);
      expect(await repo.recordDeviceEvent(record)).toBe(true);
      await repo.forgetDeviceEvent("nobody", "nothing"); // absent: no error
    });

    it("creates an incident with an id and version 0, and reads it back", async () => {
      const created = await repo.createIncident(draftIncident());
      expect(created.id).toBeTruthy();
      expect(created.version).toBe(0);
      const byId = await repo.getIncident(created.id);
      expect(byId).toMatchObject({ key: "wristband-001:boot1-1", status: "detected", version: 0 });
      expect(byId?.opened_at).toEqual(new Date("2026-11-19T12:00:00.000Z"));
      expect((await repo.getIncidentByKey("wristband-001:boot1-1"))?.id).toBe(created.id);
      expect(await repo.getIncident("nope")).toBeUndefined();
      expect(await repo.getIncidentByKey("nope")).toBeUndefined();
    });

    it("refuses a second incident with the same key", async () => {
      await repo.createIncident(draftIncident());
      await expect(repo.createIncident(draftIncident())).rejects.toBeInstanceOf(DuplicateKeyError);
    });

    it("finds the latest non-final incident of a device", async () => {
      await repo.createIncident(
        draftIncident({ key: "d:1", status: "cancelled", opened_at: new Date("2026-11-19T10:00:00Z") }),
      );
      const older = await repo.createIncident(
        draftIncident({ key: "d:2", status: "alarm", opened_at: new Date("2026-11-19T11:00:00Z") }),
      );
      const newer = await repo.createIncident(
        draftIncident({ key: "d:3", status: "escalating", opened_at: new Date("2026-11-19T12:00:00Z") }),
      );
      expect((await repo.findLatestNonFinalByDevice("wristband-001"))?.id).toBe(newer.id);
      const open = await repo.findNonFinalByPerson("person_seu_jose");
      expect(open.map((i) => i.id)).toEqual([newer.id, older.id]);
      expect(await repo.findLatestNonFinalByDevice("other-device")).toBeUndefined();
    });

    it("lists a person's incidents newest first, with a status filter and a limit", async () => {
      await repo.createIncident(draftIncident({ key: "d:1", status: "resolved", opened_at: new Date("2026-11-19T10:00:00Z") }));
      await repo.createIncident(draftIncident({ key: "d:2", status: "escalating", opened_at: new Date("2026-11-19T11:00:00Z") }));
      await repo.createIncident(draftIncident({ key: "d:3", status: "dismissed", opened_at: new Date("2026-11-19T12:00:00Z") }));
      await repo.createIncident(draftIncident({ key: "d:4", person_id: "other", opened_at: new Date("2026-11-19T13:00:00Z") }));

      const all = await repo.listIncidentsByPerson("person_seu_jose");
      expect(all.map((i) => i.key)).toEqual(["d:3", "d:2", "d:1"]);
      const open = await repo.listIncidentsByPerson("person_seu_jose", { status: "open" });
      expect(open.map((i) => i.key)).toEqual(["d:2"]);
      const one = await repo.listIncidentsByPerson("person_seu_jose", { limit: 1 });
      expect(one.map((i) => i.key)).toEqual(["d:3"]);
    });

    it("lists the escalations that are due", async () => {
      const due = new Date("2026-11-19T12:00:00Z");
      const make = (key: string, status: "escalating" | "acknowledged", next?: Date) =>
        draftIncident({
          key,
          status,
          escalation: { started_at: due, next_due_at: next, steps: [] },
        });
      await repo.createIncident(make("d:due", "escalating", new Date("2026-11-19T11:59:59Z")));
      await repo.createIncident(make("d:exact", "escalating", due));
      await repo.createIncident(make("d:later", "escalating", new Date("2026-11-19T12:00:01Z")));
      await repo.createIncident(make("d:none", "escalating", undefined));
      await repo.createIncident(make("d:ack", "acknowledged", new Date("2026-11-19T11:00:00Z")));
      const found = await repo.listDueEscalations(due);
      expect(found.map((i) => i.key).sort()).toEqual(["d:due", "d:exact"]);
    });

    it("lists escalating incidents that have no escalation and no SAMU guidance", async () => {
      const when = new Date("2026-11-19T12:00:00Z");
      const guidance = { at: when, kind: "samu_guidance" as const, actor: "system" as const, text: "x" };
      await repo.createIncident(draftIncident({ key: "n:stuck", status: "escalating" }));
      await repo.createIncident(draftIncident({ key: "n:started", status: "escalating", escalation: { started_at: when, next_due_at: when, steps: [] } }));
      await repo.createIncident(draftIncident({ key: "n:nopolicy", status: "escalating", timeline: [guidance] }));
      await repo.createIncident(draftIncident({ key: "n:ack", status: "acknowledged" }));
      const found = await repo.listEscalatingWithoutEscalation();
      expect(found.map((i) => i.key)).toEqual(["n:stuck"]);
    });

    it("replaceIncident stores the change and bumps the version", async () => {
      const created = await repo.createIncident(draftIncident());
      const stored = await repo.replaceIncident({ ...created, status: "alarm", note: "x" });
      expect(stored).toMatchObject({ status: "alarm", note: "x", version: 1 });
      expect(await repo.getIncident(created.id)).toMatchObject({ status: "alarm", version: 1 });
    });

    it("replaceIncident replaces the whole document: an omitted optional field is removed", async () => {
      const created = await repo.createIncident(draftIncident());
      const withFields = await repo.replaceIncident({ ...created, note: "temporary", closed_at: new Date("2026-11-19T12:10:00Z") });
      expect(withFields).toMatchObject({ note: "temporary" });
      const { note: _note, closed_at: _closedAt, ...without } = withFields!;
      const replaced = await repo.replaceIncident(without);
      expect(replaced?.version).toBe(2);
      expect(replaced?.note).toBeUndefined();
      expect(replaced?.closed_at).toBeUndefined();
      const read = await repo.getIncident(created.id);
      expect(read?.note).toBeUndefined();
      expect(read?.closed_at).toBeUndefined();
    });

    it("replaceIncident refuses a stale version", async () => {
      const created = await repo.createIncident(draftIncident());
      await repo.replaceIncident({ ...created, status: "alarm" });
      const stale = await repo.replaceIncident({ ...created, status: "cancelled" });
      expect(stale).toBeUndefined();
      expect((await repo.getIncident(created.id))?.status).toBe("alarm");
    });

    it("keeps dates and nested data through a round trip", async () => {
      const at = new Date("2026-11-19T12:00:05.123Z");
      const created = await repo.createIncident(
        draftIncident({
          sensor_trace: { impact_g: 8.9, checked: { mad_g: 0.009, gyro_median_dps: 3, calm: true } },
          timeline: [{ at, kind: "detected", actor: "device", data: { impact_g: 8.9 } }],
          clip: { clip_id: "clp_1", seconds: 30, received_at: at },
        }),
      );
      const read = await repo.getIncident(created.id);
      expect(read?.timeline[0]?.at).toEqual(at);
      expect(read?.timeline[0]?.data).toEqual({ impact_g: 8.9 });
      expect(read?.sensor_trace.checked?.calm).toBe(true);
      expect(read?.clip?.received_at).toEqual(at);
    });

    it("returns copies: changing a result does not change the stored incident", async () => {
      const created = await repo.createIncident(draftIncident());
      const read = await repo.getIncident(created.id);
      read!.timeline.push({ at: new Date(), kind: "note", actor: "system" });
      expect((await repo.getIncident(created.id))?.timeline).toHaveLength(0);
    });

    describe("demo persons", () => {
      it("keeps the demo data through a round trip; a regular person has none", async () => {
        const person = demoPerson("demo_a", "+5581999990001", { access_hashes: ["h1", "h2"] });
        await repo.upsertPerson(person);
        await repo.upsertPerson({ person_id: "p_plain", display_name: "Plain" });
        const read = await repo.getPerson("demo_a");
        expect(read).toMatchObject({ person_id: "demo_a", display_name: "Seu José" });
        expect(read?.demo).toEqual(person.demo);
        expect((await repo.getPerson("p_plain"))?.demo).toBeUndefined();
      });

      it("finds a demo person by any of its access hashes, active or not", async () => {
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001", { access_hashes: ["h1", "h2"] }));
        await repo.upsertPerson(demoPerson("demo_b", "+5581999990002", { access_hashes: ["h3"], active: false, deactivated_at: T0 }));
        expect((await repo.findDemoPersonByAccessHash("h2"))?.person_id).toBe("demo_a");
        expect((await repo.findDemoPersonByAccessHash("h3"))?.person_id).toBe("demo_b");
        expect(await repo.findDemoPersonByAccessHash("nope")).toBeUndefined();
      });

      it("lists only the active demo person ids, sorted", async () => {
        await repo.upsertPerson(demoPerson("demo_b", "+5581999990002"));
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001"));
        await repo.upsertPerson(demoPerson("demo_c", "+5581999990003", { active: false, deactivated_at: T0 }));
        await repo.upsertPerson({ person_id: "p_plain", display_name: "Plain" });
        expect(await repo.listActiveDemoPersonIds()).toEqual(["demo_a", "demo_b"]);
      });

      it("finds the active demo person of an owner phone, whatever its spelling", async () => {
        await repo.upsertPerson(demoPerson("demo_old", "+5581999990001", { active: false, deactivated_at: T0 }));
        await repo.upsertPerson(demoPerson("demo_a", "+55 81 99999-0001"));
        expect((await repo.findActiveDemoPersonByOwnerPhone("5581 9999 0001"))?.person_id).toBe("demo_a");
        expect((await repo.findActiveDemoPersonByOwnerPhone("+5581999990001"))?.person_id).toBe("demo_a");
        expect(await repo.findActiveDemoPersonByOwnerPhone("+5581999990009")).toBeUndefined();
      });

      it("refuses a second active demo person for the same owner phone, but not after the first is inactive", async () => {
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001"));
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001", { last_used_at: hoursLater(1) })); // same person: fine
        await expect(repo.upsertPerson(demoPerson("demo_b", "+558199990001"))).rejects.toBeInstanceOf(DuplicateKeyError);
        expect(await repo.getPerson("demo_b")).toBeUndefined();
        await repo.deactivateDemoPerson("demo_a", hoursLater(2));
        await repo.upsertPerson(demoPerson("demo_b", "+558199990001"));
        expect((await repo.findActiveDemoPersonByOwnerPhone("+5581999990001"))?.person_id).toBe("demo_b");
      });

      it("refuses an access hash that another person already has", async () => {
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001", { access_hashes: ["h1"] }));
        await repo.upsertPerson(demoPerson("demo_b", "+5581999990002", { access_hashes: ["h2"] }));
        await repo.upsertPerson(demoPerson("demo_e1", "+5581999990003", { access_hashes: [] })); // empty lists never collide
        await repo.upsertPerson(demoPerson("demo_e2", "+5581999990004", { access_hashes: [] }));
        await expect(repo.upsertPerson(demoPerson("demo_c", "+5581999990005", { access_hashes: ["h1"] }))).rejects.toBeInstanceOf(DuplicateKeyError);
        await expect(repo.addDemoAccessHash("demo_b", "h1")).rejects.toBeInstanceOf(DuplicateKeyError);
        expect((await repo.getPerson("demo_b"))?.demo?.access_hashes).toEqual(["h2"]);
        expect((await repo.findDemoPersonByAccessHash("h1"))?.person_id).toBe("demo_a");
      });

      it("adds an access hash once, and only to an active demo person", async () => {
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001", { access_hashes: ["h1"] }));
        await repo.upsertPerson(demoPerson("demo_off", "+5581999990002", { active: false, deactivated_at: T0 }));
        await repo.upsertPerson({ person_id: "p_plain", display_name: "Plain" });
        expect(await repo.addDemoAccessHash("demo_a", "h2")).toBe(true);
        expect(await repo.addDemoAccessHash("demo_a", "h2")).toBe(true);
        expect((await repo.getPerson("demo_a"))?.demo?.access_hashes).toEqual(["h1", "h2"]);
        expect(await repo.addDemoAccessHash("demo_off", "h9")).toBe(false);
        expect(await repo.addDemoAccessHash("p_plain", "h9")).toBe(false);
        expect(await repo.addDemoAccessHash("nobody", "h9")).toBe(false);
        expect(await repo.findDemoPersonByAccessHash("h9")).toBeUndefined();
        expect((await repo.getPerson("p_plain"))?.demo).toBeUndefined();
      });

      it("setPersonAddress changes only the address, and never brings back a retired demo person's", async () => {
        await repo.upsertPerson({ person_id: "p_plain", display_name: "Plain" });
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001", { access_hashes: ["h1"] }));
        await repo.upsertPerson(demoPerson("demo_off", "+5581999990002", { active: false, deactivated_at: T0 }));
        expect(await repo.setPersonAddress("p_plain", "Rua P, 1")).toBe(true);
        expect(await repo.getPerson("p_plain")).toMatchObject({ person_id: "p_plain", display_name: "Plain", address: "Rua P, 1" });
        // A hash added meanwhile (enter) stays: only the address is written.
        expect(await repo.addDemoAccessHash("demo_a", "h2")).toBe(true);
        expect(await repo.setPersonAddress("demo_a", "Rua A, 2")).toBe(true);
        const a = await repo.getPerson("demo_a");
        expect(a?.address).toBe("Rua A, 2");
        expect(a?.demo).toMatchObject({ access_hashes: ["h1", "h2"], active: true });
        // A retired demo person stays retired and without an address.
        expect(await repo.setPersonAddress("demo_off", "Rua X, 9")).toBe(false);
        const off = await repo.getPerson("demo_off");
        expect(off?.address).toBeUndefined();
        expect(off?.demo?.active).toBe(false);
        expect(await repo.setPersonAddress("nobody", "Rua Y, 1")).toBe(false);
        expect(await repo.getPerson("nobody")).toBeUndefined();
      });

      it("touch moves last_used_at forward only, and never makes a regular person a demo one", async () => {
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001"));
        await repo.upsertPerson({ person_id: "p_plain", display_name: "Plain" });
        await repo.touchDemoPerson("demo_a", hoursLater(3));
        await repo.touchDemoPerson("demo_a", hoursLater(1)); // older: ignored
        expect((await repo.getPerson("demo_a"))?.demo?.last_used_at).toEqual(hoursLater(3));
        await repo.upsertPerson(demoPerson("demo_off", "+5581999990002", { active: false, deactivated_at: T0 }));
        await repo.touchDemoPerson("demo_off", hoursLater(3)); // inactive: not touched
        expect((await repo.getPerson("demo_off"))?.demo?.last_used_at).toEqual(T0);
        await repo.touchDemoPerson("p_plain", hoursLater(3));
        await repo.touchDemoPerson("nobody", hoursLater(3));
        expect((await repo.getPerson("p_plain"))?.demo).toBeUndefined();
        expect(await repo.getPerson("nobody")).toBeUndefined();
      });

      it("deactivate marks the person inactive and anonymises the caregivers only that person has", async () => {
        await repo.upsertPerson({ ...demoPerson("demo_a", "+5581999990001", { access_hashes: ["h1"] }), phone: "+5581999990001", address: "Rua A, 1" });
        await repo.upsertPerson({ person_id: "p_other", display_name: "Other" });
        await repo.upsertCaregiver({ caregiver_id: "cg_owner", name: "Robério", phone: "+5581999990001" });
        await repo.upsertCaregiver({ caregiver_id: "cg_shared", name: "Maria", phone: "+5581999990005" });
        await repo.upsertCaregiver({ caregiver_id: "cg_else", name: "Pedro", phone: "+5581999990006" });
        await repo.upsertMembership(member("demo_a", "cg_owner"));
        await repo.upsertMembership(member("demo_a", "cg_shared"));
        await repo.upsertMembership(member("p_other", "cg_shared"));
        await repo.upsertMembership(member("p_other", "cg_else"));

        expect(await repo.deactivateDemoPerson("demo_a", hoursLater(5))).toBe(true);
        const after = await repo.getPerson("demo_a");
        expect(after?.demo).toMatchObject({ active: false, deactivated_at: hoursLater(5), access_hashes: ["h1"], owner_phone_key: "" });
        expect(after?.phone).toBeUndefined();
        expect(after?.address).toBeUndefined();
        expect(await repo.getCaregiver("cg_owner")).toEqual({ caregiver_id: "cg_owner", name: "Avaliador removido", phone: "" });
        expect(await repo.getCaregiver("cg_shared")).toMatchObject({ name: "Maria", phone: "+5581999990005" });
        expect(await repo.getCaregiver("cg_else")).toMatchObject({ name: "Pedro" });
        expect(await repo.findActiveDemoPersonByOwnerPhone("+5581999990001")).toBeUndefined();
        expect(await repo.listActiveDemoPersonIds()).toEqual([]);

        // A second call says it was not active and keeps the first time, but still finishes the anonymisation
        // (as after a crash between the two steps).
        await repo.upsertCaregiver({ caregiver_id: "cg_owner", name: "Robério", phone: "+5581999990001" });
        expect(await repo.deactivateDemoPerson("demo_a", hoursLater(9))).toBe(false);
        expect((await repo.getPerson("demo_a"))?.demo?.deactivated_at).toEqual(hoursLater(5));
        expect(await repo.getCaregiver("cg_owner")).toMatchObject({ name: "Avaliador removido", phone: "" });
        expect(await repo.deactivateDemoPerson("p_other", hoursLater(9))).toBe(false);
        expect(await repo.deactivateDemoPerson("nobody", hoursLater(9))).toBe(false);
        expect(await repo.getCaregiver("cg_else")).toMatchObject({ name: "Pedro" });
      });

      describe("retireDemoPerson (the one teardown entry point)", () => {
        async function seedDemoWithData(): Promise<{ mine: string; theirs: string }> {
          await repo.upsertPerson({ ...demoPerson("demo_a", "+5581999990001", { access_hashes: ["h1"] }), phone: "+5581999990001", address: "Rua A, 1" });
          await repo.upsertPerson({ person_id: "p_other", display_name: "Other" });
          await repo.upsertCaregiver({ caregiver_id: "cg_owner", name: "Robério", phone: "+5581999990001" });
          await repo.upsertCaregiver({ caregiver_id: "cg_shared", name: "Maria", phone: "+5581999990005" });
          await repo.upsertMembership(member("demo_a", "cg_owner"));
          await repo.upsertMembership(member("demo_a", "cg_shared"));
          await repo.upsertMembership(member("p_other", "cg_shared"));
          await repo.upsertDevice({ device_id: "phone-a", person_id: "demo_a", token_hash: "t" });
          await repo.upsertDevice({ device_id: "phone-b", person_id: "p_other", token_hash: "t" });
          await repo.upsertPolicy({ ...policy, person_id: "demo_a" });
          await repo.upsertPolicy({ ...policy, person_id: "p_other" });
          const mine = await repo.createIncident(draftIncident({ key: "phone-a:1", person_id: "demo_a", device_id: "phone-a" }));
          const theirs = await repo.createIncident(draftIncident({ key: "phone-b:1", person_id: "p_other", device_id: "phone-b" }));
          return { mine: mine.id, theirs: theirs.id };
        }

        async function expectRetired(mine: string): Promise<void> {
          const after = await repo.getPerson("demo_a");
          expect(after?.demo).toMatchObject({ active: false, owner_phone_key: "", access_hashes: ["h1"] });
          expect(after?.phone).toBeUndefined();
          expect(after?.address).toBeUndefined();
          expect(await repo.getCaregiver("cg_owner")).toMatchObject({ name: "Avaliador removido", phone: "" });
          expect(await repo.getIncident(mine)).toBeUndefined();
          expect(await repo.getDevice("phone-a")).toBeUndefined();
          expect(await repo.listMemberships("demo_a")).toEqual([]);
          expect(await repo.getPolicy("demo_a")).toBeUndefined();
        }

        it("anonymises, deletes the data and deactivates, touching nobody else", async () => {
          const { mine, theirs } = await seedDemoWithData();
          expect(await repo.retireDemoPerson("demo_a", hoursLater(5))).toBe(true);
          await expectRetired(mine);
          expect((await repo.getPerson("demo_a"))?.demo?.deactivated_at).toEqual(hoursLater(5));
          expect(await repo.getCaregiver("cg_shared")).toMatchObject({ name: "Maria", phone: "+5581999990005" });
          expect(await repo.getIncident(theirs)).toBeDefined();
          expect(await repo.getDevice("phone-b")).toBeDefined();
          expect(await repo.listMemberships("p_other")).toHaveLength(1);
          expect(await repo.getPolicy("p_other")).toBeDefined();
          expect(await repo.retireDemoPerson("demo_a", hoursLater(9))).toBe(false); // again: nothing left, no error
          expect((await repo.getPerson("demo_a"))?.demo?.deactivated_at).toEqual(hoursLater(5));
        });

        it("finishes the job on a person that was only deactivated before", async () => {
          const { mine } = await seedDemoWithData();
          await repo.deactivateDemoPerson("demo_a", hoursLater(5));
          await repo.upsertCaregiver({ caregiver_id: "cg_owner", name: "Robério", phone: "+5581999990001" });
          expect(await repo.retireDemoPerson("demo_a", hoursLater(9))).toBe(false);
          await expectRetired(mine);
        });

        it("never touches a regular person or an unknown id", async () => {
          const { theirs } = await seedDemoWithData();
          expect(await repo.retireDemoPerson("p_other", hoursLater(5))).toBe(false);
          expect(await repo.retireDemoPerson("nobody", hoursLater(5))).toBe(false);
          expect(await repo.getIncident(theirs)).toBeDefined();
          expect(await repo.getDevice("phone-b")).toBeDefined();
          expect(await repo.getPolicy("p_other")).toBeDefined();
          expect(await repo.getCaregiver("cg_shared")).toMatchObject({ name: "Maria" });
        });
      });

      it("lists the active demo persons not used since a time", async () => {
        await repo.upsertPerson(demoPerson("demo_idle", "+5581999990001", { last_used_at: hoursLater(1) }));
        await repo.upsertPerson(demoPerson("demo_edge", "+5581999990002", { last_used_at: hoursLater(10) }));
        await repo.upsertPerson(demoPerson("demo_busy", "+5581999990003", { last_used_at: hoursLater(20) }));
        await repo.upsertPerson(demoPerson("demo_off", "+5581999990004", { last_used_at: hoursLater(1), active: false, deactivated_at: hoursLater(2) }));
        await repo.upsertPerson({ person_id: "p_plain", display_name: "Plain" });
        const idle = await repo.listDemoPersonsIdleSince(hoursLater(10));
        expect(idle.map((p) => p.person_id)).toEqual(["demo_idle"]);
        expect(idle[0]?.demo?.last_used_at).toEqual(hoursLater(1));
      });

      it("lists the ids of the demo persons deactivated since a time, sorted", async () => {
        await repo.upsertPerson(demoPerson("demo_b", "+5581999990001", { active: false, deactivated_at: hoursLater(12) }));
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990002", { active: false, deactivated_at: hoursLater(10) })); // the edge counts
        await repo.upsertPerson(demoPerson("demo_old", "+5581999990003", { active: false, deactivated_at: hoursLater(9) }));
        await repo.upsertPerson(demoPerson("demo_live", "+5581999990004", { last_used_at: hoursLater(1) }));
        await repo.upsertPerson({ person_id: "p_plain", display_name: "Plain" });
        expect(await repo.listInactiveDemoPersonIdsSince(hoursLater(10))).toEqual(["demo_a", "demo_b"]);
        // Deactivating moves a person into the list; the time is the first deactivation, never a later one.
        await repo.deactivateDemoPerson("demo_live", hoursLater(11));
        await repo.deactivateDemoPerson("demo_old", hoursLater(11));
        expect(await repo.listInactiveDemoPersonIdsSince(hoursLater(10))).toEqual(["demo_a", "demo_b", "demo_live"]);
        expect(await repo.listInactiveDemoPersonIdsSince(hoursLater(13))).toEqual([]);
      });

      it("deletePersonData removes the person's incidents, wristbands, their events, links and policy", async () => {
        await repo.upsertPerson(demoPerson("demo_a", "+5581999990001"));
        await repo.upsertCaregiver({ caregiver_id: "cg1", name: "Maria", phone: "+5581999990005" });
        await repo.upsertMembership(member("demo_a", "cg1"));
        await repo.upsertMembership(member("p_other", "cg1"));
        await repo.upsertDevice({ device_id: "phone-a", person_id: "demo_a", token_hash: "t" });
        await repo.upsertDevice({ device_id: "phone-b", person_id: "p_other", token_hash: "t" });
        await repo.upsertPolicy({ ...policy, person_id: "demo_a" });
        await repo.upsertPolicy({ ...policy, person_id: "p_other" });
        const mine = await repo.createIncident(draftIncident({ key: "phone-a:1", person_id: "demo_a", device_id: "phone-a" }));
        const theirs = await repo.createIncident(draftIncident({ key: "phone-b:1", person_id: "p_other", device_id: "phone-b" }));
        const event = { device_id: "phone-a", event_id: "1", type: "fall_detected", received_at: T0, payload: {} };
        await repo.recordDeviceEvent(event);
        await repo.recordDeviceEvent({ ...event, device_id: "phone-b" });

        await repo.deletePersonData("demo_a");

        expect(await repo.getIncident(mine.id)).toBeUndefined();
        expect(await repo.listIncidentsByPerson("demo_a")).toEqual([]);
        expect(await repo.getDevice("phone-a")).toBeUndefined();
        expect(await repo.listMemberships("demo_a")).toEqual([]);
        expect(await repo.getPolicy("demo_a")).toBeUndefined();
        expect(await repo.recordDeviceEvent(event)).toBe(true); // forgotten, so it is new again
        // The person record (with its demo data) and the caregiver records stay; nobody else is touched.
        expect((await repo.getPerson("demo_a"))?.demo?.active).toBe(true);
        expect(await repo.getCaregiver("cg1")).toMatchObject({ name: "Maria" });
        expect(await repo.getIncident(theirs.id)).toBeDefined();
        expect(await repo.getDevice("phone-b")).toBeDefined();
        expect(await repo.listMemberships("p_other")).toHaveLength(1);
        expect(await repo.getPolicy("p_other")).toBeDefined();
        expect(await repo.recordDeviceEvent({ ...event, device_id: "phone-b" })).toBe(false);
        await repo.deletePersonData("nobody"); // absent: no error
      });
    });

    describe("last inbound WhatsApp message per phone", () => {
      it("is undefined until a message arrives, then keeps the latest time", async () => {
        expect(await repo.lastWhatsAppInbound("551111110001")).toBeUndefined();
        const t1 = new Date("2026-11-19T12:00:00.000Z");
        const t2 = new Date("2026-11-19T13:00:00.000Z");
        await repo.recordWhatsAppInbound("551111110001", t2);
        await repo.recordWhatsAppInbound("551111110001", t1); // a late, older delivery never moves it back
        expect(await repo.lastWhatsAppInbound("551111110001")).toEqual(t2);
        expect(await repo.lastWhatsAppInbound("551111110002")).toBeUndefined();
      });
    });
  });
}
