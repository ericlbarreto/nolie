import { z } from "zod";
import { quotesAbout } from "../voice/conversations.js";
import { weekdayHour } from "../voice/datetime.js";
import { CATEGORY } from "../voice/person-routes.js";
import type { EventRow } from "../voice/store.js";
import { chartBlock, type Block } from "./blocks.js";
import type { AgentData } from "./data.js";
import { esc, violatesSafety } from "./guardrails.js";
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
export type ProposalKind = "create_task" | "claim_task" | "task_done";
export interface Proposal {
  kind: ProposalKind;
  payload: Record<string, string>;
  label: string;
}
export interface ToolEnv {
  data: AgentData;
  now: Date;
  caregiverId?: string;
  /** Records a proposal for the caregiver to confirm. Nothing is done until then. Absent = the agent cannot propose. */
  propose?: (p: Proposal) => Promise<{ id: string }>;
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
    return { text: open.slice(0, 20).map((t) => `- ${esc(t.text)} (${owner(t)}) [id: ${esc(t.id)}]`).join("\n") };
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
  description: "Os remédios cadastrados (apelido, nome, dose registrada, para que serve, situação do estoque). Só informa o cadastro; nunca orienta uso.",
  input_schema: { type: "object", properties: {}, additionalProperties: false },
  async run(_input, env) {
    const meds = await env.data.medications();
    if (!meds.length) return { text: "Nenhum remédio cadastrado." };
    return { text: meds.map((m) => `- ${esc(m.alias)} → ${esc(m.name)}${m.dose ? ` ${esc(m.dose)}` : ""} (${m.purpose ? `para: ${esc(m.purpose)}; ` : ""}estoque: ${esc(m.stock_status)})`).join("\n") };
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

/** The most transcript text one answer carries, whatever the number of notes. */
const CONSULTATION_CHARS = 1500;

const consultation_notes: Tool = {
  name: "consultation_notes",
  description:
    "O que foi dito em consultas que a família gravou (só o texto, com data e a consulta). Use para 'o que o médico disse?'. Só cite o que está ali; nunca interprete nem diagnostique.",
  input_schema: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 90, description: "Quantos dias para trás (padrão 30)." } }, additionalProperties: false },
  async run(input, env) {
    const { days } = z.object({ days: z.number().int().min(1).max(90).default(30) }).parse(input ?? {});
    const notes = [...(await env.data.consultations(sinceIso(env.now, days)))].sort((a, b) => b.at.localeCompare(a.at)); // the newest first, so the cut drops the oldest
    if (!notes.length) return { text: `Nenhuma consulta gravada nos últimos ${days} dias.` };
    let left = CONSULTATION_CHARS;
    const lines: string[] = [];
    for (const n of notes) {
      if (left <= 0) break;
      const cut = n.transcript.length > left;
      const said = cut ? `${n.transcript.slice(0, left)}…` : n.transcript;
      left -= n.transcript.length;
      lines.push(`- ${ddmm(spYmd(n.at))}${n.appointmentTitle ? ` [${esc(n.appointmentTitle)}]` : ""} “${esc(said)}”`);
    }
    return { text: lines.join("\n") };
  },
};

export const TOOLS: Tool[] = [recent_messages, open_tasks, upcoming_appointments, week_summary, medications, show_chart, consultation_notes];

const NOT_DONE_YET = "Proposta criada: o familiar precisa confirmar. Ainda não foi feito.";

async function proposed(env: ToolEnv, p: Proposal): Promise<ToolResult> {
  if (!env.propose) throw new Error("propose_unavailable");
  const { id } = await env.propose(p);
  return { text: NOT_DONE_YET, blocks: [{ type: "confirm", proposal_id: id, label: p.label, kind: p.kind }] };
}

const TaskId = z.object({ task_id: z.string().trim().min(1).max(80) });
const taskSchema = { type: "object", properties: { task_id: { type: "string", description: "O id da tarefa (veja open_tasks)." } }, required: ["task_id"], additionalProperties: false };

async function openTask(env: ToolEnv, id: string) {
  const task = (await env.data.todos()).find((t) => t.id === id && !t.done);
  if (!task) throw new Error("task_not_found");
  return task;
}

const propose_create_task: Tool = {
  name: "propose_create_task",
  description: "Propõe criar uma tarefa para a família. Nada é criado até o familiar confirmar; depois de chamar, diga que está esperando a confirmação.",
  input_schema: { type: "object", properties: { text: { type: "string", maxLength: 120, description: "A tarefa, em poucas palavras." } }, required: ["text"], additionalProperties: false },
  async run(input, env) {
    // The payload keeps the raw trimmed text (it becomes the task title); only the label shown around the model's text is defused.
    const text = z.object({ text: z.string().trim().min(1).max(120) }).parse(input ?? {}).text;
    if (violatesSafety(text)) throw new Error("unsafe_task"); // a dose or a diagnosis never becomes a task authored by the agent
    return proposed(env, { kind: "create_task", payload: { text }, label: `criar a tarefa “${esc(text)}”` });
  },
};

const propose_claim_task: Tool = {
  name: "propose_claim_task",
  description: "Propõe que o familiar fique com uma tarefa em aberto. Nada muda até ele confirmar; depois de chamar, diga que está esperando a confirmação.",
  input_schema: taskSchema,
  async run(input, env) {
    const { task_id } = TaskId.parse(input ?? {});
    const task = await openTask(env, task_id);
    return proposed(env, { kind: "claim_task", payload: { task_id }, label: `ficar com a tarefa “${esc(task.text)}”` });
  },
};

const propose_task_done: Tool = {
  name: "propose_task_done",
  description: "Propõe marcar uma tarefa em aberto como feita. Nada muda até o familiar confirmar; depois de chamar, diga que está esperando a confirmação.",
  input_schema: taskSchema,
  async run(input, env) {
    const { task_id } = TaskId.parse(input ?? {});
    const task = await openTask(env, task_id);
    return proposed(env, { kind: "task_done", payload: { task_id }, label: `marcar como feita a tarefa “${esc(task.text)}”` });
  },
};

const PROPOSE_TOOLS: Tool[] = [propose_create_task, propose_claim_task, propose_task_done];

/** The tools for one turn: the read tools, plus the propose tools when there is somewhere to send a proposal. */
export const toolsFor = (env: ToolEnv): Tool[] => (env.propose ? [...TOOLS, ...PROPOSE_TOOLS] : TOOLS);
