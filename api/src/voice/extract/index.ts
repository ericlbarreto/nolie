import type { ExtractedEvent } from "../contract.js";
import { norm, quoteInTranscript } from "../text.js";
import { extractWithRules, type ExtractCtx } from "./rules.js";

export type ExtractFn = (transcript: string, ctx: ExtractCtx) => Promise<ExtractedEvent[]>;

/**
 * Orquestra a extracao:
 *  1. As regras de URGENCIA rodam sempre (rapidas e independentes do LLM).
 *  2. O extrator primario (LLM ou regras) devolve os eventos; se falhar, cai nas regras.
 *  3. Eventos cuja citacao nao existe na transcricao sao descartados (anti-alucinacao).
 */
export function makeExtractor(primary: ExtractFn | null) {
  return async function extract(transcript: string, ctx: ExtractCtx): Promise<{ events: ExtractedEvent[]; engine: "rules" | "llm" | "llm_fallback_rules" }> {
    const ruleEvents = extractWithRules(transcript, ctx);
    const urgent = ruleEvents.filter((e) => e.type === "urgent");
    let events: ExtractedEvent[];
    let engine: "rules" | "llm" | "llm_fallback_rules" = "rules";
    if (primary) {
      try {
        const llm = await primary(transcript, ctx);
        const hasUrgent = llm.some((e) => e.type === "urgent");
        events = hasUrgent ? llm : [...llm, ...urgent];
        engine = "llm";
      } catch {
        events = ruleEvents;
        engine = "llm_fallback_rules";
      }
    } else {
      events = ruleEvents;
    }
    const valid = events.filter((e) => quoteInTranscript(e.raw_quote, transcript));
    // urgente nunca e descartado: se o LLM perdeu a citacao, volta o da regra
    if (urgent.length && !valid.some((e) => e.type === "urgent")) valid.push(...urgent);
    // Um trecho de emergencia gera UM evento: remove os eventos comuns que falam do mesmo trecho
    // (ex.: "dor no peito" virava "urgent" pela regra e "pain" pelo LLM, contando duas vezes).
    const urgentQuotes = valid.filter((e) => e.type === "urgent").map((e) => norm(e.raw_quote));
    const overlaps = (e: ExtractedEvent) => urgentQuotes.some((u) => norm(e.raw_quote).includes(u) || u.includes(norm(e.raw_quote)));
    const merged = valid
      .filter((e) => e.type === "urgent" || !overlaps(e))
      // dois eventos de emergencia do mesmo trecho (regra + LLM): fica o de citacao mais completa
      .filter((e, i, arr) => e.type !== "urgent" || !arr.some((o, j) => j !== i && o.type === "urgent" && norm(o.raw_quote).length > norm(e.raw_quote).length && norm(o.raw_quote).includes(norm(e.raw_quote))));
    valid.length = 0;
    valid.push(...merged);
    return { events: valid, engine };
  };
}
