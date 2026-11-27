import { describe, expect, it } from "vitest";
import { geoErrorState, shouldSend, toReport } from "./location";

const base = { at: 1_000_000, lat: -23.56, lng: -46.65 };
// ~0.0001 deg of latitude is about 11 m; 0.00054 is about 60 m.
const near = (dLat: number) => ({ ...base, lat: base.lat + dLat });

describe("shouldSend", () => {
  it("sends the first reading", () => {
    expect(shouldSend(undefined, base)).toBe(true);
  });
  it("skips 4 min and 10 m", () => {
    expect(shouldSend(base, { ...near(0.00009), at: base.at + 4 * 60_000 })).toBe(false);
  });
  it("sends after 5 min even without moving", () => {
    expect(shouldSend(base, { ...base, at: base.at + 300_000 })).toBe(true);
  });
  it("sends after 1 min and 60 m", () => {
    expect(shouldSend(base, { ...near(0.00054), at: base.at + 60_000 })).toBe(true);
  });
});

describe("toReport", () => {
  it("rounds accuracy and stamps the reading's own time", () => {
    const p = { coords: { latitude: -23.56, longitude: -46.65, accuracy: 24.6 }, timestamp: 1764000000000 } as GeolocationPosition;
    expect(toReport(p)).toEqual({ lat: -23.56, lng: -46.65, accuracy_m: 25, captured_at: "2025-11-24T16:00:00.000Z" });
  });
});

describe("geoErrorState", () => {
  it("maps permission denied", () => {
    expect(geoErrorState({ code: 1 })).toBe("denied");
  });
  it("maps position unavailable and timeout", () => {
    expect(geoErrorState({ code: 2 })).toBe("unavailable");
    expect(geoErrorState({ code: 3 })).toBe("unavailable");
  });
});
