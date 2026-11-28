import type { MedRow } from "./store.js";

/** minusculas, sem acento, espacos colapsados */
export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Divide a transcricao em frases (cada frase e uma citacao literal possivel). */
export function splitSentences(t: string): string[] {
  return t
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** A citacao precisa existir na transcricao (ignora acento, caixa e espacos). */
export function quoteInTranscript(quote: string, transcript: string): boolean {
  const q = norm(quote);
  return q.length > 0 && norm(transcript).includes(q);
}

/** "o da pressão" -> "remédio da pressão" (para frases ao idoso e a familia). */
export function friendlyAlias(alias: string): string {
  return alias.replace(/^o (d[aeo]s? )/i, "remédio $1");
}

const MED_STOP = new Set(["o", "a", "os", "as", "da", "do", "das", "dos", "de", "pra", "pro", "para", "meu", "minha", "aquele", "aquela", "remedio", "remedios", "remedinho", "medicamento", "comprimido", "pilula"]);
/**
 * O apelido do cadastro casa com a fala pelas PALAVRAS-CHAVE, ignorando artigos e preposicoes:
 * "o da pressao" casa com "remedio de pressao", "o da pressao" e "pro remedio da pressao".
 */
export function aliasMatches(alias: string, hayNorm: string): boolean {
  const keys = aliasKeys(alias);
  if (keys.length === 0) return hayNorm.includes(norm(alias));
  const words = new Set(hayNorm.split(/[^a-z0-9]+/).filter(Boolean));
  return keys.every((k) => words.has(k));
}
const aliasKeys = (alias: string) => norm(alias).split(" ").filter((t) => t.length >= 3 && !MED_STOP.has(t));

/** Other ways people say a purpose (normalized). No "dor" or "sono": too generic to point at one medicine. */
export const PURPOSE_SYNONYMS: Record<string, string[]> = {
  pressao: ["pressao alta", "hipertensao"],
  diabetes: ["diabete", "acucar", "glicose"],
  colesterol: [],
  tireoide: ["tiroide"],
};

/** The words of a purpose ("pressão, coração" -> "pressao", "coracao") and their synonyms, normalized. */
export function purposeTerms(purpose?: string | null): string[] {
  const out: string[] = [];
  for (const t of (purpose ?? "").split(",").map(norm).filter(Boolean)) {
    for (const x of [t, ...(PURPOSE_SYNONYMS[t] ?? [])]) if (!out.includes(x)) out.push(x);
  }
  return out;
}

/**
 * Tested against the text BEFORE a purpose word: the word only counts right after a medicine word or "o da/do"
 * ("o remedio da pressao", "o da pressao"). "Minha pressao subiu" is about his health, not a medicine.
 */
export const MED_CUE = /\b(remedio|remedios|comprimido|comprimidos|medicamento|pilula|o d[aeo]s?|a d[aeo]s?)\s+(?:d[aeo]s?\s+|pra\s+|pro\s+|para\s+)?$/;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** True when one of the terms appears as whole words right after MED_CUE. */
function cuedTerm(terms: string[], textNorm: string): boolean {
  return terms.some((t) => {
    const re = new RegExp(`(?<![a-z0-9])${escapeRe(t)}(?![a-z0-9])`, "g");
    for (const m of textNorm.matchAll(re)) if (MED_CUE.test(textNorm.slice(0, m.index))) return true;
    return false;
  });
}

/** The medicine's purpose was said as a medicine: "acabou o remedio da pressao", never "minha pressao subiu". */
export function purposeMatches(med: Pick<MedRow, "purpose">, textNorm: string): boolean {
  return cuedTerm(purposeTerms(med.purpose), textNorm);
}

/**
 * The speech points at this registered medicine, by its alias or its purpose. An alias made of a name
 * ("Losartana") matches by its words; an alias that describes the medicine ("o da pressao") is a purpose
 * word too, so its words need MED_CUE as well.
 */
export function medMatches(med: Pick<MedRow, "alias" | "purpose">, textNorm: string): boolean {
  if (purposeMatches(med, textNorm)) return true;
  const keys = aliasKeys(med.alias);
  const describes = keys.length > 0 && keys.length < norm(med.alias).split(" ").length;
  if (!describes) return aliasMatches(med.alias, textNorm);
  return aliasMatches(med.alias, textNorm) && cuedTerm([keys.join(" ")], textNorm);
}

/**
 * Nome de remedio que o idoso FALOU e que nao esta no cadastro ("paracetamol"). So vira sugestao quando
 * parece um nome (uma palavra, sem "do/da/de/pra"): "o remedio do coracao" e descricao, nao nome.
 */
/** Words that describe a pill instead of naming it ("o remédio branco"): never a name to search for. */
const MED_DESCRIPTORS = new Set(["branco", "branca", "azul", "verde", "amarelo", "amarela", "vermelho", "vermelha", "rosa", "laranja", "roxo", "preto", "preta", "grande", "pequeno", "pequena", "redondo", "redonda", "comprido", "comprida", "outro", "outra", "mesmo", "mesma", "novo", "nova", "velho", "velha", "forte", "fraco", "fraca", "bom", "boa", "tal", "negocio", "coisa", "treco", "liquido", "gotas", "xarope", "pomada", "creme"]);
export function suggestMedName(spoken: string | null | undefined): string | null {
  if (!spoken) return null;
  if (norm(spoken).split(/[^a-z0-9]+/).some((w) => MED_DESCRIPTORS.has(w))) return null;
  if (/\b(d[aeo]s?|pra|pro|para)\b/.test(norm(spoken))) return null;
  const words = spoken.trim().split(/\s+/).filter((w) => w.length >= 3 && !MED_STOP.has(norm(w)));
  const only = words[0];
  if (words.length !== 1 || !only || !/^[\p{L}]{5,40}$/u.test(only)) return null;
  return only.charAt(0).toUpperCase() + only.slice(1).toLowerCase();
}

/**
 * Words the speech recogniser should prefer (Deepgram "keyterm"): the days of the week, as they are written, and the words of the
 * appointments. Without them the recogniser sometimes glues "quarta feira" into "quartafeira" or writes "5ª feira".
 */
export const SPEECH_VOCAB = [
  "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo",
  "consulta", "cardiologista", "ortopedista", "exame", "farmácia",
];

const WEEKDAY_NAME: Record<string, string> = { segunda: "segunda", terca: "terça", "terça": "terça", quarta: "quarta", quinta: "quinta", sexta: "sexta" };
/**
 * Writes the days of the week the usual way ("quartafeira", "quarta feira", "Quarta - feira" -> "quarta-feira") so the phrase that is
 * stored, shown and read by the agent is the one that was said. Only the five "-feira" days: nothing else is touched.
 */
export function normalizeTranscript(text: string): string {
  return text.replace(/\b(segunda|ter[cç]a|quarta|quinta|sexta)\s*-?\s*feiras?\b/gi, (m, d: string) => {
    const base = WEEKDAY_NAME[d.toLowerCase()] ?? d.toLowerCase();
    return `${/^[A-ZÀ-Ý]/.test(m) ? base[0]!.toUpperCase() + base.slice(1) : base}-feira${/feiras$/i.test(m) ? "s" : ""}`;
  });
}

/** The phrase that finds a medicine in speech: "o de pressão" from its purpose, or its name when it has none. */
export function autoAlias(purpose: string | null | undefined, name: string): string {
  const first = purpose?.split(/[\s,]+/).find(Boolean); // "pressão, coração" -> "pressão"
  return first ? `o de ${first}` : name;
}
