const digits = (raw: string): string => raw.replace(/\D/g, "");

/**
 * The key two spellings of the same person share. A Brazilian mobile is 55 + area code + 9 + eight digits, but
 * WhatsApp often delivers it without the extra 9, so the key drops it.
 */
export function phoneKey(raw: string): string {
  const d = digits(raw);
  if (d.startsWith("55") && d.length === 13 && d[4] === "9") return `${d.slice(0, 4)}${d.slice(5)}`;
  return d;
}

export const samePhone = (a: string, b: string): boolean => phoneKey(a) === phoneKey(b);

/** `+55…25`: enough to recognise the number in a log, not enough to use it. */
export const maskPhone = (p: string): string => (p.length > 6 ? `${p.slice(0, 3)}…${p.slice(-2)}` : "…");

/** WhatsApp ids come as digits only. */
export const toE164 = (waId: string): string => `+${digits(waId)}`;
