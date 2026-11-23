import { z } from "zod";
import type { EventType } from "./contract.js";
import { ACTIONABLE, availableTools, DEFAULT_PLAN, MANDATORY_FAMILY_NOTICE, TOOLS, type PlannableKind, type ToolContext } from "./tools.js";
import { norm } from "./text.js";

export interface PlanStep {
  tool: PlannableKind;
  reason: string;
  /** Se este passo falhar, cancela os seguintes (padrao: continua; "se nao achar preco, tudo bem"). */
  stop_on_failure: boolean;
  params?: { doctor_id?: string };
}
export interface Plan {
  source: "agent" | "rules" | "rules_fallback";
  model?: string;
  steps: PlanStep[];
  /** Observacoes do sistema (o que foi ignorado, o que foi imposto). Auditoria. */
  notes: string[];
}
export interface PlanInput {
  type: EventType;
  quote: string;
  confidence: number;
  hold: boolean;
  ctx: ToolContext;
}
export type Planner = (i: PlanInput) => Promise<Plan>;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

interface RawStep { tool: string; reason?: string; stop_on_failure?: boolean; doctor_id?: string }

/** Escolhe o medico: o indicado pelo agente, senao um cuja especialidade aparece na fala, senao o unico cadastrado. */
function pickDoctor(i: PlanInput, wanted?: string): string | null {
  const ds = i.ctx.doctors;
  if (wanted && ds.some((d) => d.id === wanted)) return wanted;
  const q = norm(i.quote);
  const bySpecialty = ds.filter((d) => d.specialty && q.includes(norm(d.specialty)));
  if (bySpecialty.length === 1) return bySpecialty[0]!.id;
  if (ds.length === 1) return ds[0]!.id;
  return null;
}

/**
 * Valida e normaliza o plano (venha do agente ou das regras). O CODIGO decide o que e permitido:
 * ferramenta desconhecida/indisponivel/que nao se aplica e descartada; sem repeticao; ordem canonica;
 * aviso a familia obrigatorio para remedio; medico ambiguo nao e contatado.
 */
export function finalizePlan(i: PlanInput, raw: RawStep[], source: Plan["source"], model?: string): Plan {
  const avail = new Map(availableTools(i.type, i.ctx).map((t) => [t.kind as string, t]));
  const notes: string[] = [];
  const seen = new Set<string>();
  const steps: PlanStep[] = [];
  for (const r of raw.slice(0, 12)) {
    const meta = avail.get(r.tool);
    if (!meta) { notes.push(`"${r.tool}" ignorada (não existe, não está configurada ou não se aplica a ${i.type})`); continue; }
    if (seen.has(r.tool)) continue;
    seen.add(r.tool);
    const step: PlanStep = { tool: meta.kind, reason: clip((r.reason ?? "").trim() || "Passo padrão.", 160), stop_on_failure: !!r.stop_on_failure };
    if (meta.kind === "message_doctor") {
      const id = pickDoctor(i, r.doctor_id);
      if (!id) { notes.push("médico ambíguo: a mensagem ao médico não foi planejada (o cuidador precisa escolher)"); seen.delete(r.tool); continue; }
      step.params = { doctor_id: id };
    }
    steps.push(step);
  }
  if (MANDATORY_FAMILY_NOTICE.includes(i.type) && avail.has("whatsapp") && !seen.has("whatsapp")) {
    steps.push({ tool: "whatsapp", reason: "Aviso à família é obrigatório para remédio.", stop_on_failure: false });
    notes.push("aviso à família acrescentado pelo sistema (obrigatório para remédio)");
  }
  // Something goes to the Nolie agenda and the family connected Google Agenda: the event goes there too. The model must not decide to skip it.
  if (seen.has("calendar") && avail.has("google_calendar") && !seen.has("google_calendar")) {
    steps.push({ tool: "google_calendar", reason: "Evento também no Google Agenda conectado.", stop_on_failure: false });
    notes.push("Google Agenda acrescentado pelo sistema (o item vai para a agenda e o Google está conectado)");
  }
  steps.sort((a, b) => TOOLS[a.tool].rank - TOOLS[b.tool].rank);
  return { source, model, steps, notes };
}

/** Planejador de regras: os passos padrao, filtrados pelo que esta disponivel. Tambem e o plano de reserva. */
export function rulesPlan(i: PlanInput, source: Plan["source"] = "rules"): Plan {
  const kinds = DEFAULT_PLAN[i.type] ?? [];
  return finalizePlan(i, kinds.map((tool) => ({ tool, reason: "Regra padrão para este tipo de relato." })), source);
}

const AgentOutput = z.object({
  steps: z.array(z.object({ tool: z.string(), reason: z.string().max(240), stop_on_failure: z.boolean().optional(), doctor_id: z.string().optional() })).max(10),
});

const SYSTEM = `Você é o planejador de ações da Nolie, um assistente de família de idosos. Recebe UM relato do idoso e a lista de FERRAMENTAS DISPONÍVEIS agora (já filtrada pelo que está configurado). Decida quais ferramentas usar para ajudar a família.
Regras:
- Use apenas ferramentas da lista "available_tools". Nunca invente ferramenta. Cada uma no máximo uma vez.
- Se algo não está na lista, é porque não está configurado: não tente contornar.
- Ferramentas de busca podem falhar ou não achar nada; isso não deve impedir os passos seguintes (stop_on_failure=false), a menos que o passo seguinte dependa dele.
- Se o relato vai para a agenda (calendar) e google_calendar está disponível, use os dois.
- Para remédio, avisar a família é obrigatório. O aviso à família (whatsapp) vai sempre por último.
- Se o relato citar uma especialidade ou médico, escolha em message_doctor o doctor_id certo da lista; se houver dúvida, não use message_doctor.
- Não há ferramenta para comprar ou pagar. Não aconselhe dose nem diagnostique.
- reason: uma frase curta em português dizendo por que escolheu o passo.
Responda chamando submit_plan.`;

export function makeAgentPlanner(o: { apiKey: string; model: string; timeoutMs?: number; fetchImpl?: typeof fetch }): Planner {
  const f = o.fetchImpl ?? fetch;
  const schema = z.toJSONSchema(AgentOutput) as Record<string, unknown>;
  return async (i) => {
    const tools = availableTools(i.type, i.ctx).map((t) => ({ name: t.kind, description: t.description, risk: t.risk }));
    const payload = {
      event: { type: i.type, quote: i.quote, confidence: i.confidence, awaiting_caregiver_confirmation: i.hold },
      available_tools: tools,
      configured: { google_calendar: i.ctx.googleCalendar, doctors: i.ctx.doctors.map((d) => ({ doctor_id: d.id, specialty: d.specialty ?? "não informada" })) },
    };
    const res = await f("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(o.timeoutMs ?? 10000),
      headers: { "content-type": "application/json", "x-api-key": o.apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: o.model, max_tokens: 800, system: SYSTEM,
        tools: [{ name: "submit_plan", description: "Entrega o plano de passos", input_schema: schema }],
        tool_choice: { type: "tool", name: "submit_plan" },
        messages: [{ role: "user", content: JSON.stringify(payload) }],
      }),
    });
    if (!res.ok) throw new Error(`planner_http_${res.status}`);
    const data = (await res.json()) as { content?: Array<{ type: string; input?: unknown }> };
    const out = AgentOutput.parse(data.content?.find((b) => b.type === "tool_use")?.input);
    return finalizePlan(i, out.steps, "agent", o.model);
  };
}

/** Agente quando houver (com plano de regras como reserva se falhar); so regras caso contrario. Relatos que nao geram acao nao chamam o agente. */
export function makePlanner(agent: Planner | null): Planner {
  return async (i) => {
    if (!ACTIONABLE.includes(i.type)) return { source: "rules", steps: [], notes: [] };
    if (!agent) return rulesPlan(i);
    try {
      return await agent(i);
    } catch (e) {
      const p = rulesPlan(i, "rules_fallback");
      p.notes.push(`agente indisponível (${String((e as Error).message ?? e).slice(0, 80)}): usei o plano padrão`);
      return p;
    }
  };
}
