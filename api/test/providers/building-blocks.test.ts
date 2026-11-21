import { describe, expect, it } from "vitest";
import { normalizePhone } from "../../src/alerts/escalation/providers/phone.js";
import { metaSignature, twilioSignature, verifyMeta, verifyTwilio } from "../../src/alerts/escalation/providers/signatures.js";

describe("normalizePhone", () => {
  it("keeps only a plus and the digits", () => {
    expect(normalizePhone("+55 (11) 91234-5678")).toBe("+5511912345678");
  });
  it("refuses a number without the international prefix", () => {
    expect(normalizePhone("11 91234-5678")).toBeUndefined();
    expect(normalizePhone("+55 1")).toBeUndefined();
  });
});

describe("signatures", () => {
  it("accepts the Twilio signature of the same url and fields, in any field order", () => {
    const url = "https://x.example/api/webhooks/twilio/voice/gather?incident=a&order=2";
    const header = twilioSignature("secret-token", url, { Digits: "1", CallSid: "CA1" });
    expect(verifyTwilio("secret-token", url, { CallSid: "CA1", Digits: "1" }, header)).toBe(true);
  });
  it("refuses a changed field, another token, or no header", () => {
    const url = "https://x.example/a";
    const header = twilioSignature("secret-token", url, { Digits: "1" });
    expect(verifyTwilio("secret-token", url, { Digits: "2" }, header)).toBe(false);
    expect(verifyTwilio("other-token", url, { Digits: "1" }, header)).toBe(false);
    expect(verifyTwilio("secret-token", url, { Digits: "1" }, undefined)).toBe(false);
  });
  it("checks the Meta signature of the raw body", () => {
    const body = '{"a":1}';
    expect(verifyMeta("app-secret", body, metaSignature("app-secret", body))).toBe(true);
    expect(verifyMeta("app-secret", body + " ", metaSignature("app-secret", body))).toBe(false);
    expect(verifyMeta("app-secret", body, undefined)).toBe(false);
  });
});
