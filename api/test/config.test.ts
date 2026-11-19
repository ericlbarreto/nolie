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
