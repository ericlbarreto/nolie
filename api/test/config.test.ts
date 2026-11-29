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

describe("WEB_PUBLIC_URL", () => {
  it("is optional and empty counts as unset", () => {
    expect(loadConfig({}).WEB_PUBLIC_URL).toBeUndefined();
    expect(loadConfig({ WEB_PUBLIC_URL: "" }).WEB_PUBLIC_URL).toBeUndefined();
  });
  it("takes an https address and drops a trailing slash", () => {
    expect(loadConfig({ WEB_PUBLIC_URL: "https://nolie.example/" }).WEB_PUBLIC_URL).toBe("https://nolie.example");
    expect(loadConfig({ WEB_PUBLIC_URL: "https://nolie.example" }).WEB_PUBLIC_URL).toBe("https://nolie.example");
  });
  it("refuses http and non-URLs", () => {
    expect(() => loadConfig({ WEB_PUBLIC_URL: "http://nolie.example" })).toThrow();
    expect(() => loadConfig({ WEB_PUBLIC_URL: "nolie" })).toThrow();
  });
});
