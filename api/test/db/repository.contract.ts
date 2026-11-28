import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DuplicateKeyError, type Repository } from "../../src/db/repository.js";
import type { Device, EscalationPolicy, Membership } from "../../src/db/types.js";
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
