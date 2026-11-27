/** A model answer that gives a dose, tells what to take, or names a cause or a diagnosis is never sent. */
export const ADVICE = /\d+\s?(mg|ml|comprimid|gotas)|\btome\b|\btomar\b|aumente a dose|diagn[óo]stico|voc[êe] tem\b|[ée] sinal de/i;

export const violatesSafety = (text: string): boolean => ADVICE.test(text);

/** Text that goes inside a tag: one line, and no angle brackets that could close or open a tag. */
export const esc = (s: string): string => s.replace(/\s+/g, " ").trim().replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const MAX_PARAGRAPHS = 3;

/** An answer in 1 to 3 short paragraphs, split on blank lines. */
export function paragraphsOf(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).slice(0, MAX_PARAGRAPHS);
}
