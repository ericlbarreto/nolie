import { describe, expect, it } from "vitest";
import { assertEvaluatorModeReady, evaluatorModeProblems, loadConfig } from "../src/config.js";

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

describe("evaluator mode settings", () => {
  it("defaults to off with the plan's limits", () => {
    const config = loadConfig({});
    expect(config).toMatchObject({
      ONBOARDING_REQUIRED: "0",
      DEMO_MAX_ACTIVE: 20,
      DEMO_TTL_DAYS: 14,
      SIGNUPS_PER_HOUR: 30,
      SIGNUPS_PER_IP_PER_HOUR: 5,
      STARTS_PER_HOUR: 300,
      TRUST_PROXY_HOPS: 1,
    });
    expect(config.AGENT_WHATSAPP_NUMBER).toBeUndefined();
    expect(config.ACCESS_SECRET).toBeUndefined();
    expect(config.DEMO_ADMIN_TOKEN).toBeUndefined();
  });
  it("reads the limits and refuses bad values", () => {
    expect(loadConfig({ DEMO_MAX_ACTIVE: "2", DEMO_TTL_DAYS: "1", SIGNUPS_PER_HOUR: "3", SIGNUPS_PER_IP_PER_HOUR: "1" })).toMatchObject({
      DEMO_MAX_ACTIVE: 2, DEMO_TTL_DAYS: 1, SIGNUPS_PER_HOUR: 3, SIGNUPS_PER_IP_PER_HOUR: 1,
    });
    expect(loadConfig({ STARTS_PER_HOUR: "50", TRUST_PROXY_HOPS: "0" })).toMatchObject({ STARTS_PER_HOUR: 50, TRUST_PROXY_HOPS: 0 });
    expect(() => loadConfig({ TRUST_PROXY_HOPS: "-1" })).toThrow();
    expect(() => loadConfig({ STARTS_PER_HOUR: "0" })).toThrow();
    expect(() => loadConfig({ ONBOARDING_REQUIRED: "yes" })).toThrow();
    expect(() => loadConfig({ DEMO_MAX_ACTIVE: "0" })).toThrow();
    expect(() => loadConfig({ DEMO_TTL_DAYS: "x" })).toThrow();
  });
  it("stores the agent number as E.164, with or without the +", () => {
    expect(loadConfig({ AGENT_WHATSAPP_NUMBER: "+5511912345678" }).AGENT_WHATSAPP_NUMBER).toBe("+5511912345678");
    expect(loadConfig({ AGENT_WHATSAPP_NUMBER: "5511912345678" }).AGENT_WHATSAPP_NUMBER).toBe("+5511912345678");
    expect(loadConfig({ AGENT_WHATSAPP_NUMBER: "" }).AGENT_WHATSAPP_NUMBER).toBeUndefined();
    expect(() => loadConfig({ AGENT_WHATSAPP_NUMBER: "11 91234-5678" })).toThrow();
    expect(() => loadConfig({ AGENT_WHATSAPP_NUMBER: "+123" })).toThrow();
    expect(() => loadConfig({ AGENT_WHATSAPP_NUMBER: "+05511912345678" })).toThrow(); // E.164 never starts with 0
    expect(() => loadConfig({ AGENT_WHATSAPP_NUMBER: "011912345678" })).toThrow();
    expect(loadConfig({ AGENT_WHATSAPP_NUMBER: "1415555012" }).AGENT_WHATSAPP_NUMBER).toBe("+1415555012");
  });
  it("refuses a short ACCESS_SECRET or DEMO_ADMIN_TOKEN; empty counts as unset", () => {
    expect(() => loadConfig({ ACCESS_SECRET: "short" })).toThrow();
    expect(loadConfig({ ACCESS_SECRET: "" }).ACCESS_SECRET).toBeUndefined();
    expect(loadConfig({ ACCESS_SECRET: "a".repeat(32) }).ACCESS_SECRET).toBe("a".repeat(32));
    expect(() => loadConfig({ DEMO_ADMIN_TOKEN: "short" })).toThrow();
    expect(loadConfig({ DEMO_ADMIN_TOKEN: "admin-token-123456" }).DEMO_ADMIN_TOKEN).toBe("admin-token-123456");
  });
});

describe("evaluator mode startup checks", () => {
  /** Everything evaluator mode needs, so each test breaks one thing. */
  const ready: NodeJS.ProcessEnv = {
    ONBOARDING_REQUIRED: "1",
    MONGODB_URI: "mongodb://127.0.0.1:27017/nolie",
    ACCESS_SECRET: "s".repeat(32),
    AGENT_WHATSAPP_NUMBER: "+5511912345678",
    DEV_TOOLS: "0",
  };

  it("finds nothing wrong in mode 0, whatever else is set", () => {
    expect(evaluatorModeProblems(loadConfig({ DEV_ENDPOINTS: "1", TWILIO_ALLOW_UNSIGNED: "1" }))).toEqual([]);
    expect(() => assertEvaluatorModeReady(loadConfig({}))).not.toThrow();
  });
  it("finds nothing wrong in a ready mode 1", () => {
    expect(evaluatorModeProblems(loadConfig(ready))).toEqual([]);
    expect(evaluatorModeProblems(loadConfig({ ...ready, DEV_TOOLS: undefined, NODE_ENV: "production" }))).toEqual([]);
  });
  it.each([
    ["no MongoDB", { MONGODB_URI: undefined }, /active-listening/],
    ["voice turned off", { VOICE_ENABLED: "0" }, /active-listening/],
    ["no ACCESS_SECRET", { ACCESS_SECRET: undefined }, /ACCESS_SECRET/],
    ["no AGENT_WHATSAPP_NUMBER", { AGENT_WHATSAPP_NUMBER: undefined }, /AGENT_WHATSAPP_NUMBER/],
    ["DEV_ENDPOINTS=1", { DEV_ENDPOINTS: "1" }, /DEV_ENDPOINTS/],
    ["TWILIO_ALLOW_UNSIGNED=1", { TWILIO_ALLOW_UNSIGNED: "1" }, /TWILIO_ALLOW_UNSIGNED/],
    ["DEV_TOOLS on", { DEV_TOOLS: "1" }, /DEV_TOOLS/],
    ["dev tools on by default outside production", { DEV_TOOLS: undefined, NODE_ENV: "development" }, /DEV_TOOLS/],
  ])("refuses mode 1 with %s", (_name, change, message) => {
    const config = loadConfig({ ...ready, ...change });
    const problems = evaluatorModeProblems(config);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
    expect(() => assertEvaluatorModeReady(config)).toThrow(message);
  });
  it("lists every problem at once", () => {
    expect(evaluatorModeProblems(loadConfig({ ONBOARDING_REQUIRED: "1", DEV_ENDPOINTS: "1" }))).toHaveLength(5);
  });
});
