import type { ActionKind, EventType } from "./contract.js";

/**
 * Catalogo de FERRAMENTAS que o agente pode escolher. O agente decide QUAIS usar; este catalogo define
 * o que existe, quando se aplica, o risco e a ordem. Nao existe ferramenta de compra ou pagamento.
 * Risco: internal (so dados do app) | family (mensagem a familia) | third_party (mensagem a alguem de fora, ex.: medico).
 */
export type Risk = "internal" | "family" | "third_party";
export type PlannableKind = Exclude<ActionKind, "checker_request">;

export interface ToolMeta {
  kind: PlannableKind;
  label: string;
  /** Texto que o agente le para decidir. */
  description: string;
  appliesTo: EventType[];
  risk: Risk;
  /** Ordem canonica de execucao (menor primeiro): buscas, registros, agenda, contato externo e, por ultimo, o aviso a familia. */
  rank: number;
}

export const TOOLS: Record<PlannableKind, ToolMeta> = {
  price_quote: {
    kind: "price_quote", label: "preços e farmácias", rank: 10, risk: "internal", appliesTo: ["medication_out"],
    description: "Busca preços do remédio na web e farmácias perto da casa. Somente leitura. Se não achar nada, tudo bem: os próximos passos seguem.",
  },
  todo: {
    kind: "todo", label: "tarefa", rank: 20, risk: "internal", appliesTo: ["medication_out", "exam_to_schedule", "appointment_to_schedule"],
    description: "Cria uma tarefa para a família (comprar o remédio, marcar o exame, marcar a consulta).",
  },
  reminder: {
    kind: "reminder", label: "lembrete", rank: 30, risk: "internal", appliesTo: ["exam_to_schedule", "appointment_to_schedule"],
    description: "Agenda um lembrete para o cuidador principal amanhã às 9h. Para exame que AINDA NÃO tem dia e hora; se o exame já tem dia e hora, ele vai para a agenda e este passo não se aplica.",
  },
  calendar: {
    kind: "calendar", label: "agenda", rank: 40, risk: "internal", appliesTo: ["appointment", "exam_to_schedule"],
    description: "Registra a consulta na agenda do próprio Nolie (usada no checklist e no aviso antes da consulta).",
  },
  google_calendar: {
    kind: "google_calendar", label: "Google Agenda", rank: 50, risk: "internal", appliesTo: ["appointment", "exam_to_schedule"],
    description: "Cria o evento no Google Agenda da família. Só existe se o Google Agenda estiver configurado e a data e hora forem conhecidas.",
  },
  message_doctor: {
    kind: "message_doctor", label: "mensagem ao médico", rank: 60, risk: "third_party", appliesTo: ["appointment_to_schedule"],
    description: "Envia WhatsApp ao médico ou à clínica cadastrados pedindo horários para marcar a consulta (sem dados de saúde). Só existe se houver médico cadastrado. Exige a confirmação do cuidador, salvo se a família liberou envio automático.",
  },
  whatsapp: {
    kind: "whatsapp", label: "WhatsApp à família", rank: 90, risk: "family", appliesTo: ["medication_out", "medication_missed", "exam_to_schedule", "appointment", "appointment_to_schedule"],
    description: "Avisa a família no WhatsApp resumindo o que o idoso disse e o que já foi feito. Vai sempre por último.",
  },
};

export interface Doctor { id: string; name: string; specialty: string | null; phone: string }
export interface Autonomy { family_messages: "auto" | "confirm"; third_party: "auto" | "confirm" }
export const DEFAULT_AUTONOMY: Autonomy = { family_messages: "auto", third_party: "confirm" };

/** O que existe e esta configurado para ESTE idoso agora. */
export interface ToolContext {
  googleCalendar: boolean;
  doctors: Doctor[];
  autonomy: Autonomy;
  hasContacts: boolean;
  dateResolved: boolean;
  /** False when the person described the medicine without naming it: there is nothing to look up prices for. */
  medicationNamed?: boolean;
}

export function availableTools(type: EventType, ctx: ToolContext): ToolMeta[] {
  return Object.values(TOOLS)
    .filter((t) => t.appliesTo.includes(type))
    .filter((t) => (t.kind === "google_calendar" ? ctx.googleCalendar && ctx.dateResolved : true))
    .filter((t) => (t.kind === "calendar" && type === "exam_to_schedule" ? ctx.dateResolved : true)) // an exam only goes to the agenda with a day and hour
    .filter((t) => !(type === "exam_to_schedule" && ctx.dateResolved && (t.kind === "todo" || t.kind === "reminder"))) // already scheduled: no "to schedule" task or reminder
    .filter((t) => (t.kind === "message_doctor" ? ctx.doctors.length > 0 : true))
    .filter((t) => (t.kind === "whatsapp" ? ctx.hasContacts : true))
    .filter((t) => (t.kind === "price_quote" ? ctx.medicationNamed !== false : true));
}

/** Passos padrao por tipo (usados pelo planejador de regras e como orientacao ao agente). */
export const DEFAULT_PLAN: Partial<Record<EventType, PlannableKind[]>> = {
  medication_out: ["price_quote", "todo", "whatsapp"],
  medication_missed: ["whatsapp"],
  exam_to_schedule: ["todo", "reminder", "calendar", "google_calendar", "whatsapp"],
  appointment: ["calendar", "google_calendar", "whatsapp"],
  appointment_to_schedule: ["todo", "reminder", "message_doctor", "whatsapp"],
};

/** Avisar a familia e obrigatorio nestes tipos (o agente nao pode omitir). */
export const MANDATORY_FAMILY_NOTICE: EventType[] = ["medication_out", "medication_missed"];

export const ACTIONABLE: EventType[] = ["medication_out", "medication_missed", "exam_to_schedule", "appointment", "appointment_to_schedule"];
