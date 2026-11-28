/**
 * Shapes the Painel and the diary share for a fall's escalation (built from the server's incident in `map.ts`).
 */

export type EscalationState = "done" | "current" | "next";

export interface EscalationStep {
  id: string;
  title: string;
  detail: string;
  state: EscalationState;
}

export interface ActiveAlert {
  id: string;
  /** Wall-clock time the alert fired, as shown to the family. */
  clock: string;
  title: string;
  description: string;
  /** Phone location or registered address; omitted when unknown. */
  place?: { text: string; link?: string };
  steps: EscalationStep[];
}
