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
  const keys = norm(alias).split(" ").filter((t) => t.length >= 3 && !MED_STOP.has(t));
  if (keys.length === 0) return hayNorm.includes(norm(alias));
  const words = new Set(hayNorm.split(/[^a-z0-9]+/).filter(Boolean));
  return keys.every((k) => words.has(k));
}

/**
 * Nome de remedio que o idoso FALOU e que nao esta no cadastro ("paracetamol"). So vira sugestao quando
 * parece um nome (uma palavra, sem "do/da/de/pra"): "o remedio do coracao" e descricao, nao nome.
 */
export function suggestMedName(spoken: string | null | undefined): string | null {
  if (!spoken) return null;
  if (/\b(d[aeo]s?|pra|pro|para)\b/.test(norm(spoken))) return null;
  const words = spoken.trim().split(/\s+/).filter((w) => w.length >= 3 && !MED_STOP.has(norm(w)));
  const only = words[0];
  if (words.length !== 1 || !only || !/^[\p{L}]{5,40}$/u.test(only)) return null;
  return only.charAt(0).toUpperCase() + only.slice(1).toLowerCase();
}
