/**
 * Phone mask for the caregiver's profile. The server sends the fall alert only to numbers in international
 * format ("+" and 10 to 15 digits, api/src/alerts/escalation/providers/phone.ts), so the field always keeps
 * a "+": a Brazilian number typed without country code gets "+55".
 */

/** Only the digits, with Brazil's 55 added when the number has no country code (10 or 11 digits with DDD). */
export function phoneDigits(raw: string): string {
  const d = raw.replace(/\D/g, "").slice(0, 15);
  if (!raw.trim().startsWith("+") && (d.length === 10 || d.length === 11)) return `55${d}`;
  return d;
}

/** "+55 81 99999-0001" while typing; other countries keep "+<digits>". */
export function formatPhone(raw: string): string {
  const typedPlus = raw.trim().startsWith("+");
  const d = raw.replace(/\D/g, "").slice(0, 15);
  if (!d) return typedPlus ? "+" : "";
  // Still typing a local number (no "+", no country code yet): show it as DDD + number.
  const br = typedPlus ? (d.startsWith("55") ? d.slice(2) : null) : d.startsWith("55") && d.length > 11 ? d.slice(2) : d;
  if (br === null) return `+${d}`;
  const ddd = br.slice(0, 2);
  const rest = br.slice(2, 11);
  const split = rest.length > 8 ? 5 : 4;
  const num = rest.length > split ? `${rest.slice(0, split)}-${rest.slice(split)}` : rest;
  return ["+55", ddd, num].filter(Boolean).join(" ");
}

/** True when the server will be able to send to this number. */
export function isSendablePhone(raw: string): boolean {
  return /^\d{10,15}$/.test(phoneDigits(raw));
}
