import type { DeviceEvent, IncidentView } from "@nolie/shared";
import { DuplicateKeyError, type Repository } from "../../db/repository.js";
import { updateIncidentWithRetry } from "../../db/update.js";
import type { Device, Incident } from "../../db/types.js";
import type { EventBus } from "../../services/bus.js";
import {
  applyCaregiverAction,
  applyDeviceEvent,
  type ActionResult,
  type CaregiverAction,
  type Effect,
} from "./state-machine.js";
import type { Locator } from "./location.js";
import { toIncidentView } from "./view.js";

/** A wristband counts as online if it reported within the last 3 minutes (three heartbeats). */
export const ONLINE_WINDOW_MS = 3 * 60 * 1000;

export function isOnline(device: Pick<Device, "last_seen_at">, now: Date): boolean {
  return device.last_seen_at !== undefined && now.getTime() - device.last_seen_at.getTime() <= ONLINE_WINDOW_MS;
}

export interface IncidentServiceDeps {
  repo: Repository;
  bus: EventBus;
  /** Injectable for tests. Default: the real clock. */
  clock?: () => Date;
  /**
   * Runs the effects the state machine asks for (for example starting the escalation).
   * Must return the latest stored incident. Default: nothing happens.
   */
  onEffect?: (effect: Effect, incident: Incident) => Promise<Incident>;
  /** The clip's URL in the view (evaluator mode signs it for the incident's person). Default: `/api/clips/<id>/audio.wav`. */
  clipUrl?: (clipId: string, incident: Incident) => string;
  /** Finds where the person is when an incident opens. Default: unknown. */
  locate?: Locator;
  logger?: { warn: (message: string) => void };
}

export interface ClipRef {
  clip_id: string;
  device_id: string;
  incident_ref?: string;
  seconds: number;
}

export type ActionOutcome =
  | { ok: true; incident: Incident }
  | { ok: false; error: "not_found" | "invalid_transition" };

/**
 * Connects the state machine to storage and to the dashboard:
 * dedupes events, finds the incident an event belongs to, stores the result with
 * optimistic concurrency, runs effects and publishes `incident_updated`.
 */
export class IncidentService {
  constructor(private readonly deps: IncidentServiceDeps) {}

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  toView(incident: Incident): IncidentView {
    return toIncidentView(incident, this.deps.clipUrl ?? ((id) => `/api/clips/${id}/audio.wav`));
  }

  async handleDeviceEvent(event: DeviceEvent): Promise<void> {
    const { repo } = this.deps;
    const device = await repo.getDevice(event.device_id);
    if (!device) {
      this.deps.logger?.warn(`event from unknown device ${event.device_id} ignored`);
      return;
    }
    const now = this.now();

    if (event.type === "heartbeat") {
      const updated = await repo.updateDeviceStatus(device.device_id, {
        last_seen_at: now,
        battery: event.battery,
        wifi_rssi: event.wifi_rssi,
        boot_id: event.boot_id,
      });
      if (updated) this.publishDeviceStatus(updated, now);
      return;
    }

    await repo.updateDeviceStatus(device.device_id, { last_seen_at: now, boot_id: event.boot_id });

    const recorded = event.id !== undefined;
    if (event.id) {
      const isNew = await repo.recordDeviceEvent({
        device_id: device.device_id,
        event_id: event.id,
        type: event.type,
        received_at: now,
        payload: event,
      });
      if (!isNew) return; // a resend of something already handled
    }

    try {
      await this.processEvent(event, device, now);
    } catch (error) {
      // Not handled: let the wristband's resend count as new instead of a duplicate.
      if (recorded && event.id) {
        try {
          await repo.forgetDeviceEvent(device.device_id, event.id);
        } catch {
          // best effort; the original error matters more
        }
      }
      throw error;
    }
  }

  private async processEvent(event: DeviceEvent, device: Device, now: Date): Promise<void> {
    const { repo } = this.deps;
    const ctx = { now, person_id: device.person_id };
    let effects: Effect[] = [];
    let opensNew = false;
    const mutate = (current: Incident): Incident | undefined => {
      effects = [];
      opensNew = false;
      const transition = applyDeviceEvent(current, event, ctx);
      if (transition.kind === "create") opensNew = true; // the open incident closed in the meantime
      if (transition.kind !== "update") return undefined;
      effects = transition.effects;
      return transition.incident;
    };

    const createNew = async (): Promise<Incident | undefined> => {
      const transition = applyDeviceEvent(null, event, ctx);
      if (transition.kind !== "create") return undefined;
      const draft = { ...transition.draft };
      const location = await this.locate(device.person_id, now);
      if (location) draft.location = location;
      try {
        const created = await repo.createIncident(draft);
        effects = transition.effects;
        return created;
      } catch (error) {
        if (error instanceof DuplicateKeyError) return undefined;
        throw error;
      }
    };

    let stored: Incident | undefined;
    if (event.type === "fall_detected" || event.type === "sos") {
      const open = (await repo.findNonFinalByPerson(device.person_id))[0];
      if (open) {
        stored = await updateIncidentWithRetry(this.deps.repo, open.id, mutate);
        // A caregiver closed it between the search and the update: this event opens a new incident.
        if (!stored && opensNew) stored = await createNew();
      } else {
        stored = await createNew();
      }
    } else {
      const target = await this.findTarget(event);
      if (!target) {
        this.deps.logger?.warn(`${event.type} from ${event.device_id} has no incident`);
        return;
      }
      stored = await updateIncidentWithRetry(this.deps.repo, target.id, mutate);
    }
    if (!stored) return;
    let current: Incident = stored;

    // Publish the stored change first, so a failing effect cannot hide it from the dashboard.
    this.publishIncident(current, now);
    for (const effect of effects) {
      try {
        const after: Incident = (await this.deps.onEffect?.(effect, current)) ?? current;
        if (after !== current) {
          current = after;
          this.publishIncident(current, now);
        }
      } catch (error) {
        this.deps.logger?.warn(`effect ${effect.type} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** The location is useful, never essential: a failing locator must not stop an alert from being created. */
  private async locate(personId: string, now: Date) {
    try {
      return await this.deps.locate?.(personId, now);
    } catch (error) {
      this.deps.logger?.warn(`locating ${personId} failed: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  /** Attaches the clip to its incident and returns that incident (or nothing if there is none). */
  async attachClip(clip: ClipRef): Promise<Incident | undefined> {
    const target = await this.findTarget({ device_id: clip.device_id, incident_ref: clip.incident_ref });
    if (!target) return undefined;
    const now = this.now();
    const stored = await updateIncidentWithRetry(this.deps.repo, target.id, (current) => {
      const next = structuredClone(current);
      next.clip = { clip_id: clip.clip_id, seconds: clip.seconds, received_at: now };
      next.updated_at = now;
      next.timeline.push({
        at: now,
        kind: "clip_attached",
        actor: "system",
        text: `Áudio de ${Math.round(clip.seconds)} s gravado`,
        data: { clip_id: clip.clip_id },
      });
      return next;
    });
    if (stored) this.publishIncident(stored, now);
    return stored;
  }

  async caregiverAction(incidentId: string, action: CaregiverAction): Promise<ActionOutcome> {
    const now = this.now();
    let outcome: ActionResult | undefined;
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      outcome = applyCaregiverAction(current, action, { now });
      return outcome.ok ? outcome.incident : undefined;
    });
    if (!stored) {
      if (outcome && !outcome.ok) return outcome;
      return { ok: false, error: "not_found" };
    }
    this.publishIncident(stored, now);
    return { ok: true, incident: stored };
  }

  /** The incident named by `incident_ref` (any status), or else the device's latest non-final one. */
  private async findTarget(ref: { device_id: string; incident_ref?: string }): Promise<Incident | undefined> {
    const { repo } = this.deps;
    if (ref.incident_ref) {
      const byKey = await repo.getIncidentByKey(`${ref.device_id}:${ref.incident_ref}`);
      if (byKey) return byKey;
    }
    return repo.findLatestNonFinalByDevice(ref.device_id);
  }

  /** Tells every dashboard that the incident changed. */
  publishIncident(incident: Incident, now: Date): void {
    this.deps.bus.publish({
      source: "system",
      received_at: now.toISOString(),
      event: { type: "incident_updated", incident: this.toView(incident) },
    });
  }

  private publishDeviceStatus(device: Device, now: Date): void {
    this.deps.bus.publish({
      source: "system",
      received_at: now.toISOString(),
      event: {
        type: "device_status",
        device_id: device.device_id,
        online: isOnline(device, now),
        battery: device.battery,
        wifi_rssi: device.wifi_rssi,
        last_seen_at: device.last_seen_at?.toISOString(),
      },
    });
  }
}
