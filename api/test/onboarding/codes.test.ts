import { describe, expect, it } from "vitest";
import {
  hashAccessCode, hashVerificationCode, newAccessCode, newVerificationCode, normalizeAccessCode, ownerPhoneFromWaId, parseNolieMessage, waLink,
} from "../../src/onboarding/codes.js";
import { SignupLimits, SlidingWindow } from "../../src/onboarding/limits.js";

const SECRET = "s".repeat(32);

describe("verification code", () => {
  it("is six digits, zero padded, and varies", () => {
    const codes = new Set(Array.from({ length: 200 }, () => newVerificationCode()));
    for (const c of codes) expect(c).toMatch(/^\d{6}$/);
    expect(codes.size).toBeGreaterThan(150);
  });

  it("is stored as an HMAC that depends on the secret and on the purpose", () => {
    const h = hashVerificationCode(SECRET, "123456");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(hashVerificationCode(SECRET, "123456"));
    expect(h).not.toBe(hashVerificationCode("t".repeat(32), "123456"));
    expect(h).not.toBe(hashVerificationCode(SECRET, "123457"));
    // The same text as an access code never gives the same hash (domain separation).
    expect(h).not.toBe(hashAccessCode(SECRET, "123456"));
  });
});

describe("parseNolieMessage", () => {
  it.each([
    ["NOLIE 123456", "123456"],
    ["nolie 123456", "123456"],
    ["Nolie123456", "123456"],
    ["  NOLIE   123456  ", "123456"],
    ["NOLIE 123 456", "123456"],
    ["NOLIE: 000042", "000042"],
    ["NOLIE 123456.", "123456"],
    ["nOlIe\n123456", "123456"],
  ])("accepts %j", (text, code) => {
    expect(parseNolieMessage(text)).toBe(code);
  });

  it.each([
    "NOLIE 12345", "NOLIE 1234567", "123456", "NOLIE", "oi NOLIE 123456", "NOLIE 123456 obrigado", "NOLIE abcdef", "", undefined,
  ])("refuses %j", (text) => {
    expect(parseNolieMessage(text)).toBeUndefined();
  });
});

describe("access code", () => {
  it("has 128 bits in 26 unambiguous base32 characters", () => {
    const codes = new Set(Array.from({ length: 100 }, () => newAccessCode()));
    expect(codes.size).toBe(100);
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it("normalizes case, separators and look-alike letters, and refuses anything else", () => {
    const code = newAccessCode();
    expect(normalizeAccessCode(code.toLowerCase())).toBe(code);
    expect(normalizeAccessCode(`${code.slice(0, 13)}-${code.slice(13)}`)).toBe(code);
    expect(normalizeAccessCode("0".repeat(25) + "O")).toBe("0".repeat(26));
    expect(normalizeAccessCode("1".repeat(24) + "IL")).toBe("1".repeat(26));
    expect(normalizeAccessCode("U".repeat(26))).toBeUndefined();
    expect(normalizeAccessCode("A".repeat(25))).toBeUndefined();
    expect(normalizeAccessCode("")).toBeUndefined();
  });

  it("hashes the normalized code", () => {
    const code = newAccessCode();
    expect(hashAccessCode(SECRET, code)).toBe(hashAccessCode(SECRET, code.toLowerCase()));
  });
});

describe("wa.me link and owner phone", () => {
  it("links to Nolie's number without the plus, with the message filled in", () => {
    expect(waLink("+5511912345678", "482913")).toBe("https://wa.me/5511912345678?text=NOLIE%20482913");
  });

  it("puts back the ninth digit WhatsApp drops from a Brazilian mobile", () => {
    expect(ownerPhoneFromWaId("558188887777")).toBe("+5581988887777");
    expect(ownerPhoneFromWaId("5581988887777")).toBe("+5581988887777");
    // A landline (first digit 2 to 5) has no ninth digit.
    expect(ownerPhoneFromWaId("551133334444")).toBe("+551133334444");
    expect(ownerPhoneFromWaId("14155550100")).toBe("+14155550100");
  });
});

describe("limits", () => {
  it("a sliding window lets `limit` hits per window and forgets old ones", () => {
    const w = new SlidingWindow(2, 3_600_000);
    const t0 = new Date("2026-11-29T10:00:00Z");
    expect(w.allowed("a", t0)).toBe(true);
    w.record("a", t0);
    w.record("a", new Date(t0.getTime() + 1000));
    expect(w.allowed("a", new Date(t0.getTime() + 2000))).toBe(false);
    expect(w.allowed("b", t0)).toBe(true);
    expect(w.allowed("a", new Date(t0.getTime() + 3_600_001))).toBe(true);
  });

  it("starts: per IP and over everyone, and a refused try costs nothing", () => {
    const limits = new SignupLimits({ perHour: 1, perIpPerHour: 2, startsPerHour: 3 });
    const t = new Date("2026-11-29T10:00:00Z");
    expect(limits.tryStart("1.1.1.1", t)).toBe(true);
    expect(limits.tryStart("1.1.1.1", t)).toBe(true);
    expect(limits.tryStart("1.1.1.1", t)).toBe(false);
    expect(limits.tryStart("2.2.2.2", t)).toBe(true);
    // The cap on starts is reached: another IP is refused too.
    expect(limits.tryStart("3.3.3.3", t)).toBe(false);
    const later = new Date(t.getTime() + 3_600_001);
    expect(limits.tryStart("1.1.1.1", later)).toBe(true);
  });

  it("only confirmed signups count against the hourly signup cap", () => {
    const limits = new SignupLimits({ perHour: 2, perIpPerHour: 100, startsPerHour: 100 });
    const t = new Date("2026-11-29T10:00:00Z");
    for (let i = 0; i < 10; i++) expect(limits.tryStart(`10.0.0.${i}`, t)).toBe(true);
    expect(limits.canConfirm(t)).toBe(true);
    limits.confirmed(t);
    limits.confirmed(t);
    expect(limits.canConfirm(t)).toBe(false);
    // Starts are refused too once the hour's signups are used up: the code could not be confirmed anyway.
    expect(limits.tryStart("10.0.1.1", t)).toBe(false);
    expect(limits.canConfirm(new Date(t.getTime() + 3_600_001))).toBe(true);
  });

  it("a sliding window counts the hits of the last window", () => {
    const w = new SlidingWindow(Infinity, 1000);
    const t = new Date("2026-11-29T10:00:00Z");
    w.record("k", t);
    w.record("k", t);
    expect(w.count("k", t)).toBe(2);
    expect(w.count("k", new Date(t.getTime() + 1001))).toBe(0);
  });
});
