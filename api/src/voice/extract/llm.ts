import { z } from "zod";
import { Extraction, type ExtractedEvent } from "../contract.js";
import type { ExtractCtx } from "./rules.js";

const SYSTEM = `Voce extrai relatos de um idoso a partir da transcricao de uma fala curta em portugues do Brasil.
Regras obrigatorias:
- Registre SOMENTE o que o idoso disse. Nao infira causa, nao diagnostique, nao sugira conduta, nao oriente dose.
- Cada evento precisa de raw_quote: um trecho LITERAL copiado da transcricao.
- Tipos: pain, symptom, cough, medication_out (acabou, esta acabando, esta faltando, PRECISA COMPRAR ou esqueceu de COMPRAR o remedio), medication_missed (esqueceu de tomar), exam_to_schedule, appointment (consulta COM dia e hora), appointment_to_schedule (precisa marcar consulta/medico, sem data), question_for_doctor, urgent.
- "urgent" so para pedido de socorro, queda, dor no peito, falta de ar, desmaio.
- context somente se o idoso disse (ex.: "depois do almoco"). Nunca invente.
- Se a fala for ambigua ou nao tiver relato de saude/rotina, devolva confidence baixa ou lista vazia.
- medication_text: o nome ou apelido do remedio exatamente como foi falado (ex.: "paracetamol", "o da pressao"), mesmo que nao esteja na lista de remedios conhecidos. Se nao foi dito qual, deixe vazio.
- specialty: em appointment e appointment_to_schedule, a especialidade ou o tipo de medico SE o idoso disse (ex.: "cardiologista", "dentista", "clinico geral"). Se nao disse, deixe vazio. Nunca invente.
- Remedios conhecidos (apelido -> nome): use o apelido que o idoso falou.
Responda chamando a ferramenta report_events.`;

export interface LlmExtractorOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Extrator por LLM (Anthropic Messages API, tool use). NAO testado contra a API real: sem chave nesta sessao. */
export function makeLlmExtractor(opts: LlmExtractorOptions) {
  const f = opts.fetchImpl ?? fetch;
  const schema = z.toJSONSchema(Extraction) as Record<string, unknown>;
  return async function extract(transcript: string, ctx: ExtractCtx): Promise<ExtractedEvent[]> {
    const meds = ctx.medications.map((m) => `${m.alias} -> ${m.name}${m.purpose ? ` (para ${m.purpose})` : ""}`).join("; ") || "nenhum";
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), opts.timeoutMs ?? 8000);
    try {
      const res = await f("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: ac.signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": opts.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: opts.model,
          max_tokens: 1024,
          system: SYSTEM,
          tools: [{ name: "report_events", description: "Registra os eventos extraidos", input_schema: schema }],
          tool_choice: { type: "tool", name: "report_events" },
          messages: [{ role: "user", content: `Remedios conhecidos: ${meds}\n\nTranscricao:\n"""${transcript}"""` }],
        }),
      });
      if (!res.ok) throw new Error(`llm_http_${res.status}`);
      const data = (await res.json()) as { content?: Array<{ type: string; input?: unknown }> };
      const block = data.content?.find((b) => b.type === "tool_use");
      return Extraction.parse(block?.input).events;
    } finally {
      clearTimeout(t);
    }
  };
}
