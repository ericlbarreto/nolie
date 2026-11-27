import { spParts } from "../time.js";

export interface PolicyConfig {
  enabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
  maxPerDay: number;
}
export type Decision = { send: true } | { send: false; reason: "disabled" | "quiet_hours" | "daily_cap"; defer: boolean };

/** May a nudge go to this caregiver now? `defer` means try again later (it is not given up). */
export function decide(o: { cfg: PolicyConfig; now: Date; sentToday: number }): Decision {
  if (!o.cfg.enabled) return { send: false, reason: "disabled", defer: false };
  const { hour } = spParts(o.now);
  const { quietStartHour: start, quietEndHour: end } = o.cfg;
  const quiet = start > end ? hour >= start || hour < end : hour >= start && hour < end;
  if (quiet) return { send: false, reason: "quiet_hours", defer: true };
  if (o.sentToday >= o.cfg.maxPerDay) return { send: false, reason: "daily_cap", defer: false };
  return { send: true };
}
