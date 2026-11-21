import { createHmac, timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Twilio signs the full public URL plus every form field (sorted by name) with the auth token. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((key) => key + params[key]).join("");
  return createHmac("sha1", authToken).update(data).digest("base64");
}

export function verifyTwilio(
  authToken: string,
  url: string,
  params: Record<string, string>,
  header: string | undefined,
): boolean {
  return !!header && safeEqual(twilioSignature(authToken, url, params), header);
}

/** Meta signs the raw request body with the app secret: `sha256=<hex>`. */
export function metaSignature(appSecret: string, rawBody: string): string {
  return "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
}

export function verifyMeta(appSecret: string, rawBody: string, header: string | undefined): boolean {
  return !!header && safeEqual(metaSignature(appSecret, rawBody), header);
}
