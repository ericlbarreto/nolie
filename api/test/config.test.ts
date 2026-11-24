import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("DEMO_TOKEN", () => {
  it("treats an empty value as unset (open routes)", () => {
    expect(loadConfig({ DEMO_TOKEN: "" }).DEMO_TOKEN).toBeUndefined();
  });
  it("accepts a long enough token and rejects a short one", () => {
    expect(loadConfig({ DEMO_TOKEN: "demo-secret-123" }).DEMO_TOKEN).toBe("demo-secret-123");
    expect(() => loadConfig({ DEMO_TOKEN: "short" })).toThrow();
  });
});

describe("empty optional variables", () => {
  it("treats an empty MONGODB_URI as unset (in-memory repository)", () => {
    expect(loadConfig({ MONGODB_URI: "" }).MONGODB_URI).toBeUndefined();
  });
  it("treats an empty LOCATION_TOKEN as unset", () => {
    expect(loadConfig({ LOCATION_TOKEN: "" }).LOCATION_TOKEN).toBeUndefined();
  });
  it("still rejects a short non-empty LOCATION_TOKEN", () => {
    expect(() => loadConfig({ LOCATION_TOKEN: "short" })).toThrow();
    expect(loadConfig({ LOCATION_TOKEN: "location-secret" }).LOCATION_TOKEN).toBe("location-secret");
  });
});

describe("SEED_ADDRESS", () => {
  it("defaults to 1 and accepts 0", () => {
    expect(loadConfig({}).SEED_ADDRESS).toBe("1");
    expect(loadConfig({ SEED_ADDRESS: "0" }).SEED_ADDRESS).toBe("0");
    expect(() => loadConfig({ SEED_ADDRESS: "x" })).toThrow();
  });
});
