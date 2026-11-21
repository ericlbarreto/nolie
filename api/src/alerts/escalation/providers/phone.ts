/**
 * Turns "+55 11 91234-5678" into "+5511912345678". Returns undefined when the number is not in
 * international format (a "+" and 10 to 15 digits), so a wrong number fails the step with a
 * clear message instead of reaching the provider.
 */
export function normalizePhone(raw: string): string | undefined {
  const compact = raw.replace(/[\s().-]/g, "");
  return /^\+\d{10,15}$/.test(compact) ? compact : undefined;
}
