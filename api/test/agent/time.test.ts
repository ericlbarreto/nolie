import { describe, expect, it } from "vitest";
import { ddmm, lastDays, sinceIso, spParts, spYmd } from "../../src/agent/time.js";

describe("São Paulo days", () => {
  it("reads the day in UTC-3", () => {
    expect(spYmd("2026-11-23T01:30:00Z")).toBe("2026-11-22");
    expect(spYmd(new Date("2026-11-23T03:00:00Z"))).toBe("2026-11-23");
  });
  it("lists the last days, oldest first", () => {
    expect(lastDays(new Date("2026-11-23T15:00:00Z"), 3)).toEqual(["2026-11-21", "2026-11-22", "2026-11-23"]);
  });
  it("starts the window at midnight in São Paulo", () => {
    expect(sinceIso(new Date("2026-11-23T15:00:00Z"), 3)).toBe("2026-11-21T03:00:00.000Z");
  });
  it("formats dd/mm", () => {
    expect(ddmm("2026-11-05")).toBe("05/11");
  });
});

describe("spParts", () => {
  it("gives the São Paulo day, hour and weekday", () => {
    expect(spParts(new Date("2026-11-29T21:30:00Z"))).toEqual({ ymd: "2026-11-29", hour: 18, weekday: 0 }); // Sunday 18:30
    expect(spParts(new Date("2026-11-23T02:00:00Z"))).toEqual({ ymd: "2026-11-22", hour: 23, weekday: 0 });
  });
});
