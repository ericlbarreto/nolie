import type { Caregiver, Channel, EscalationStep, Incident, Membership, Person } from "../../db/types.js";

/** Everything a channel adapter needs to write its message or place its call. */
export interface IncidentContext {
  incident: Incident;
  person: Person;
  caregiver: Caregiver;
  membership: Membership;
  at: Date;
  /** For example "na sala" or "local desconhecido". Short and speakable: a phone call reads it aloud. */
  locationText: string;
  /** A map link, for written messages only (never read aloud). */
  locationLink?: string;
}

export interface SendResult {
  status: "sent" | "failed";
  /** The provider's id for the message or call, if it has one. */
  provider_ref?: string;
  /** Shown in the timeline. */
  detail?: string;
}

/**
 * One way of reaching a caregiver. Stage 1 is simulated; a real WhatsApp message (P7) and a
 * real call implement the same interface. Later status changes (delivered, read, answered)
 * are reported to the conductor, not returned here.
 */
export interface ChannelAdapter {
  channel: Channel;
  send(step: EscalationStep, context: IncidentContext): Promise<SendResult>;
  /** Sends the step again in the form that needs no open 24 h window (a WhatsApp template), when the provider refused the first one late for that reason. */
  resendOutsideWindow?(step: EscalationStep, context: IncidentContext): Promise<SendResult>;
}

export type AdapterRegistry = Partial<Record<Channel, ChannelAdapter>>;
