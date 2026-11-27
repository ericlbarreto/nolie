import { z } from "zod";
import { quotesAbout } from "../voice/conversations.js";
import { weekdayHour } from "../voice/datetime.js";
import { CATEGORY } from "../voice/person-routes.js";
import type { EventRow } from "../voice/store.js";
import { chartBlock, type Block } from "./blocks.js";
import type { AgentData } from "./data.js";
import { esc } from "./guardrails.js";
import { ddmm, lastDays, sinceIso, spYmd } from "./time.js";

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}
/** `text` goes back to the model; `blocks` go to the caregiver with the reply. */
export interface ToolResult {
  text: string;
  blocks?: Block[];
}
export interface ToolEnv {
  data: AgentData;
  now: Date;
}
export interface Tool extends ToolSpec {
  run(input: unknown, env: ToolEnv): Promise<ToolResult>;
}

const CATEGORIES = ["Remédio", "Consulta", "Saúde"] as const;
const Filter = z.object({
  days: z.number().int().min(1).max(30).default(7),
  topic: z.string().trim().min(1).max(60).optional(),
  category: z.enum(CATEGORIES).optional(),
});
type Filter = z.infer<typeof Filter>;

const filterSchema = {
  type: "object",
  properties: {
    days: { type: "integer", minimum: 1, maximum: 30, description: "Quantos dias para trás (padrão 7)." },
    topic: { type: "string", maxLength: 60, description: "Assunto em poucas palavras, como ele falou (ex.: barriga, joelho, sono, tontura)." },
    category: { type: "string", enum: [...CATEGORIES], description: "Remédio, Consulta ou Saúde." },
  },
  additionalProperties: false,
};

interface View {
  at: string;
  quote: string;
  category: string;
  status: string;
}

const counted = (e: EventRow) => !(e.held && e.status === "pending"); // a message still waiting for a caregiver does not count
const view = (e: EventRow): View => ({
  at: e.occurred_at,
  quote: e.raw_quote,
  category: CATEGORY[e.type] ?? "Saúde",
  status: e.held && e.status === "pending" ? "waiting" : e.status,
});

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The quotes about a topic: same word or stem; a short topic ("dor") falls back to a plain substring. */
function about(topic: string, rows: View[]): View[] {
  const byStem = quotesAbout(topic, rows);
  if (byStem.length) return byStem as View[];
  const t = plain(topic);
  return t.length >= 3 ? rows.filter((r) => plain(r.quote).includes(t)) : [];
}

async function select(env: ToolEnv, f: Filter): Promise<View[]> {
  const rows = (await env.data.events(sinceIso(env.now, f.days), env.now.toISOString())).filter(counted).map(view);
  const inCategory = f.category ? rows.filter((r) => r.category === f.category) : rows;
  return (f.topic ? about(f.topic, inCategory) : inCategory).sort((a, b) => a.at.localeCompare(b.at));
}

const recent_messages: Tool = {
  name: "recent_messages",
  description:
    "O que ele falou nos últimos dias, com data, categoria, situação e a frase literal. Use para qualquer pergunta sobre o que ele disse, sintomas, dores, remédios ou consultas. Pode filtrar por assunto e por categoria.",
  input_schema: filterSchema,
  async run(input, env) {
    const f = Filter.parse(input ?? {});
    const rows = await select(env, f);
    const scope = `nos últimos ${f.days} dias${f.topic ? ` sobre “${esc(f.topic)}”` : ""}`;
    if (!rows.length) return { text: `Nenhum recado ${scope}.` };
    const lines = rows.slice(-20).map((r) => `- ${ddmm(spYmd(r.at))} [${r.category}, ${r.status}] “${esc(r.quote)}”`);
    return { text: `${rows.length} recado(s) ${scope}. Os mais recentes:\n${lines.join("\n")}` };
  },
};

const open_tasks: Tool = {
  name: "open_tasks",
  description: "As tarefas em aberto da família (comprar remédio, marcar exame...) e quem cuida de cada uma.",
  input_schema: { type: "object", properties: {}, additionalProperties: false },
  async run(_input, env) {
    const [todos, names] = await Promise.all([env.data.todos(), env.data.caregiverNames()]);
    const open = todos.filter((t) => !t.done);
    if (!open.length) return { text: "Nenhuma tarefa em aberto." };
    const owner = (t: (typeof open)[number]) =>
      t.owner_kind === "person" && t.owner_id ? `com ${esc(names.get(t.owner_id) ?? t.owner_id)}` : t.owner_kind === "group" ? "perguntado no grupo" : "sem responsável";
    return { text: open.slice(0, 20).map((t) => `- ${esc(t.text)} (${owner(t)})`).join("\n") };
  },
};

const upcoming_appointments: Tool = {
  name: "upcoming_appointments",
  description: "As próximas consultas e exames na agenda, com dia da semana e hora.",
  input_schema: { type: "object", properties: {}, additionalProperties: false },
  async run(_input, env) {
    const next = (await env.data.appointments()).slice(0, 5);
    if (!next.length) return { text: "Nenhum compromisso agendado." };
    return { text: next.map((a) => `- ${esc(a.title)} (${weekdayHour(a.starts_at_utc)})`).join("\n") };
  },
};

const week_summary: Tool = {
  name: "week_summary",
  description: "O resumo factual da semana (contagens do que ele falou). Use para 'como foi a semana'.",
  input_schema: { type: "object", properties: { end: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Último dia da semana, AAAA-MM-DD (padrão: hoje)." } }, additionalProperties: false },
  async run(input, env) {
    const { end } = z.object({ end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(input ?? {});
    return { text: esc(await env.data.week(end)) };
  },
};

const medications: Tool = {
  name: "medications",
  description: "Os remédios cadastrados (apelido, nome, dose registrada, situação do estoque). Só informa o cadastro; nunca orienta uso.",
  input_schema: { type: "object", properties: {}, additionalProperties: false },
  async run(_input, env) {
    const meds = await env.data.medications();
    if (!meds.length) return { text: "Nenhum remédio cadastrado." };
    return { text: meds.map((m) => `- ${esc(m.alias)} → ${esc(m.name)}${m.dose ? ` ${esc(m.dose)}` : ""} (estoque: ${esc(m.stock_status)})`).join("\n") };
  },
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const show_chart: Tool = {
  name: "show_chart",
  description:
    "Mostra ao familiar um gráfico de barras com quantas vezes algo foi dito em cada dia. Use quando ele pedir um gráfico, ou quando a resposta for sobre quantas vezes algo aconteceu em vários dias. Depois de chamar, diga em uma frase o que o gráfico mostra.",
  input_schema: filterSchema,
  async run(input, env) {
    const f = Filter.parse(input ?? {});
    const rows = await select(env, f);
    const days = lastDays(env.now, f.days);
    const counts = new Map(days.map((d) => [d, 0]));
    for (const r of rows) {
      const d = spYmd(r.at);
      if (counts.has(d)) counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    const points = days.map((d) => ({ label: ddmm(d), value: counts.get(d) ?? 0 }));
    const total = points.reduce((n, p) => n + p.value, 0);
    const what = f.topic ? `“${esc(f.topic)}”` : f.category ? f.category.toLowerCase() : "recados";
    if (total === 0) return { text: `Nenhum registro de ${what} nos últimos ${f.days} dias; não há o que mostrar em um gráfico.` };
    return {
      text: `Gráfico mostrado ao familiar: ${what} por dia, últimos ${f.days} dias, total ${total}. ${points.map((p) => `${p.label}: ${p.value}`).join("; ")}.`,
      blocks: [chartBlock({ title: `${cap(what)} por dia`, unit: "vezes", points })],
    };
  },
};

export const TOOLS: Tool[] = [recent_messages, open_tasks, upcoming_appointments, week_summary, medications, show_chart];
