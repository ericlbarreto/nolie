import { describe, expect, it } from "vitest";
import { assertEvaluatorModeReady, evaluatorModeProblems, evaluatorModeWarnings, loadConfig } from "../src/config.js";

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
    AGENT_WHATSAPP: "1",
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "1234567890",
    WHATSAPP_APP_SECRET: "app-secret",
    WHATSAPP_VERIFY_TOKEN: "verify-123",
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
    ["the agent WhatsApp channel off", { AGENT_WHATSAPP: "0" }, /WhatsApp inbound is not set up, so no signup can be confirmed \(missing: AGENT_WHATSAPP=1\)$/],
    ["no WHATSAPP_ACCESS_TOKEN", { WHATSAPP_ACCESS_TOKEN: undefined }, /missing: WHATSAPP_ACCESS_TOKEN\)/],
    ["no WHATSAPP_PHONE_NUMBER_ID", { WHATSAPP_PHONE_NUMBER_ID: "" }, /missing: WHATSAPP_PHONE_NUMBER_ID\)/],
    ["no WHATSAPP_APP_SECRET", { WHATSAPP_APP_SECRET: undefined }, /missing: WHATSAPP_APP_SECRET\)/],
    ["no WHATSAPP_VERIFY_TOKEN", { WHATSAPP_VERIFY_TOKEN: undefined }, /missing: WHATSAPP_VERIFY_TOKEN\)/],
  ])("refuses mode 1 with %s", (_name, change, message) => {
    const config = loadConfig({ ...ready, ...change });
    const problems = evaluatorModeProblems(config);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
    expect(() => assertEvaluatorModeReady(config)).toThrow(message);
  });
  it("lists every problem at once", () => {
    const problems = evaluatorModeProblems(loadConfig({ ONBOARDING_REQUIRED: "1", DEV_ENDPOINTS: "1" }));
    expect(problems).toHaveLength(6);
    expect(problems).toContain("WhatsApp inbound is not set up, so no signup can be confirmed (missing: AGENT_WHATSAPP=1, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN)");
  });
});

describe("evaluator mode startup warnings", () => {
  const ready: NodeJS.ProcessEnv = { ONBOARDING_REQUIRED: "1" };
  it("warns when speech recognition is the mock (the phone falls back to the browser's), and only in mode 1", () => {
    expect(evaluatorModeWarnings(loadConfig(ready))).toEqual([
      "speech recognition is the mock (no DEEPGRAM_API_KEY, ELEVENLABS_API_KEY or OPENAI_API_KEY, or STT_PROVIDER=mock): the phone falls back to the browser's own recognition where it has one, and says nothing where it has none",
    ]);
    expect(evaluatorModeWarnings(loadConfig({ ...ready, DEEPGRAM_API_KEY: "dg" }))).toEqual([]);
    expect(evaluatorModeWarnings(loadConfig({}))).toEqual([]);
  });
});

describe("api/.env.example", () => {
  it("loads on the defaults when every variable is present and empty", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    const names = [...text.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)];
    expect(names.length).toBeGreaterThan(60);
    expect(names.filter((m) => m[2] !== "")).toEqual([]);
    const config = loadConfig(Object.fromEntries(names.map((m) => [m[1]!, ""])));
    expect(config.PORT).toBe(4000);
    expect(config.WEB_ORIGIN).toBe("http://localhost:3000");
    expect(config.ESCALATION_TIME_SCALE).toBe(1);
    expect(config.voiceEnabled).toBe(false);
  });
});
