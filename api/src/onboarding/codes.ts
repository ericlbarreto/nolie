import { createHmac, randomBytes, randomInt } from "node:crypto";

/** How long a verification code (and its pending signup) is valid. */
export const VERIFY_TTL_MS = 10 * 60_000;

/** Crockford base32: no I, L, O or U, so a code read aloud or retyped is not misread. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ACCESS_CODE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** The 6-digit code the evaluator sends to Nolie on WhatsApp ("NOLIE 482913"). */
export function newVerificationCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** The evaluator's credential: 128 random bits as 26 base32 characters. */
export function newAccessCode(): string {
  const bytes = randomBytes(16);
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  bits <<= 2n; // 130 bits = 26 characters of 5 bits
  let out = "";
  for (let i = 25; i >= 0; i--) out += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return out;
}

/** The canonical spelling of an access code (case, dashes, spaces and look-alike letters forgiven), or undefined. */
export function normalizeAccessCode(raw: string): string | undefined {
  const code = raw.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return ACCESS_CODE.test(code) ? code : undefined;
}

const hmac = (secret: string, purpose: string, value: string) => createHmac("sha256", secret).update(`${purpose}:${value}`).digest("hex");

/** Only this is kept of a verification code. */
export const hashVerificationCode = (secret: string, code: string): string => hmac(secret, "verify", code);

/** Only this is kept of an access code (`Person.demo.access_hashes`). The code is normalized first. */
export const hashAccessCode = (secret: string, code: string): string => hmac(secret, "access", normalizeAccessCode(code) ?? code);

/** The code of a "NOLIE 123456" message, forgiving case, spaces, a colon or a final dot. Anything more is not one. */
export function parseNolieMessage(text: string | undefined): string | undefined {
  const m = /^nolie[:\-]?(\d{6})[.!]?$/i.exec((text ?? "").replace(/\s+/g, ""));
  return m?.[1];
}

/** Opens WhatsApp on Nolie's number with the message already typed. `number` is E.164 ("+55..."). */
export const waLink = (number: string, code: string): string => `https://wa.me/${number.replace(/^\+/, "")}?text=NOLIE%20${code}`;

/**
 * The evaluator's number as it is kept (E.164). WhatsApp delivers a Brazilian mobile without its ninth digit
 * (55 + area code + 8 digits starting 6 to 9); a phone call needs it, so it is put back.
 */
export function ownerPhoneFromWaId(waId: string): string {
  const d = waId.replace(/\D/g, "");
  if (d.startsWith("55") && d.length === 12 && /[6-9]/.test(d[4]!)) return `+${d.slice(0, 4)}9${d.slice(4)}`;
  return `+${d}`;
}

/** A random id such as `person_3f9a…` or `wristband-3f9a…`. */
export const randomId = (prefix: string, separator = "_"): string => `${prefix}${separator}${randomBytes(6).toString("hex")}`;
