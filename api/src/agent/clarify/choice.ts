import { medMatches, norm } from "../../voice/text.js";

export interface Option { id: string; name: string; dose: string | null; purpose?: string | null }
export type Choice = { kind: "option"; option: Option } | { kind: "other" } | { kind: "typed"; name: string } | { kind: "none" };

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const MAX_NAME = 40;
const label = (o: Option) => `${o.name}${o.dose ? ` ${o.dose}` : ""}`;

/** What the caregiver answered to "Qual remédio é?" (a number, a name or a purpose). A question, a negation or a long text is never taken as an answer. */
export function parseChoice(text: string, options: Option[], awaitingName: boolean): Choice {
  const t = text.trim();
  const n = /^(\d)\s*[).]?$/.exec(t);
  if (n) {
    const i = Number(n[1]);
    if (i >= 1 && i <= options.length) return { kind: "option", option: options[i - 1]! };
    if (i === options.length + 1) return { kind: "other" };
    return { kind: "none" };
  }
  if (!t || t.length > MAX_NAME || t.includes("?")) return { kind: "none" };
  const p = plain(t);
  if (/\bnao\b/.test(p)) return { kind: "none" }; // "não é o da pressão" says which it is NOT
  const named = options.find((o) => p.includes(plain(o.name)) || (p.length >= 4 && plain(o.name).includes(p)));
  if (named) return { kind: "option", option: named };
  // "é o da pressão": the purpose picks an option only when exactly one option is for it
  const byPurpose = options.filter((o) => o.purpose && medMatches({ alias: o.name, purpose: o.purpose }, norm(t)));
  if (byPurpose.length === 1) return { kind: "option", option: byPurpose[0]! };
  return awaitingName ? { kind: "typed", name: t } : { kind: "none" };
}

/** The question the checker gets on WhatsApp. */
export function askText(quote: string, options: Option[]): string {
  const head = `Preciso conferir uma coisa: ele disse “${quote}”. Qual remédio é?`;
  if (!options.length) return `${head} Responda com o nome.`;
  const list = [...options.map((o, i) => `${i + 1}) ${label(o)}`), `${options.length + 1}) Outro`].join(" ");
  return `${head} ${list}. Responda com o número.`;
}
