import { describe, expect, it } from "vitest";
import { decide, type PolicyConfig } from "../../../src/agent/proactive/policy.js";

const cfg: PolicyConfig = { enabled: true, quietStartHour: 22, quietEndHour: 7, maxPerDay: 3 };
const noon = new Date("2026-11-27T15:00:00Z"); // 12:00 in São Paulo

describe("decide", () => {
  it("sends in the daytime under the cap", () => {
    expect(decide({ cfg, now: noon, sentToday: 2 })).toEqual({ send: true });
  });
  it("is off when disabled", () => {
    expect(decide({ cfg: { ...cfg, enabled: false }, now: noon, sentToday: 0 })).toEqual({ send: false, reason: "disabled", defer: false });
  });
  it("waits during quiet hours, across midnight, and says it should be tried again", () => {
    for (const iso of ["2026-11-28T01:30:00Z" /* 22:30 */, "2026-11-28T05:00:00Z" /* 02:00 */, "2026-11-28T09:59:00Z" /* 06:59 */]) {
      expect(decide({ cfg, now: new Date(iso), sentToday: 0 })).toEqual({ send: false, reason: "quiet_hours", defer: true });
    }
    expect(decide({ cfg, now: new Date("2026-11-28T10:00:00Z"), sentToday: 0 }).send).toBe(true); // 07:00
  });
  it("stops at the daily cap", () => {
    expect(decide({ cfg, now: noon, sentToday: 3 })).toEqual({ send: false, reason: "daily_cap", defer: false });
  });
});
