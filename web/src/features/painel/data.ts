/**
 * Painel content. Synthetic demo data shaped like what the API will return,
 * so each block can later be swapped for a query without touching the UI.
 */

export type StatusTone = "urgent" | "resolved" | "pending" | "muted" | "ink";

export interface Greeting {
  title: string;
  /** Long line shown on desktop. */
  meta: string;
  /** Shorter line shown on phones. */
  metaShort: string;
}

export const greeting: Greeting = {
  title: "Boa tarde, Maria",
  meta: "Domingo, 15 de novembro · Seu José, 78 anos · pulseira online · bateria 78%",
  metaShort: "Domingo, 15 de novembro · pulseira online · 78%",
};

export type EscalationState = "done" | "current" | "next";

export interface EscalationStep {
  id: string;
  title: string;
  detail: string;
  state: EscalationState;
}

export interface ActiveAlert {
  id: string;
  /** Wall-clock time the alert fired, as shown to the family. */
  clock: string;
  title: string;
  description: string;
  /** Phone location or registered address; omitted when unknown. */
  place?: { text: string; link?: string };
  steps: EscalationStep[];
}

export const activeAlert: ActiveAlert = {
  id: "inc-1432",
  clock: "14h32",
  title: "Possível queda",
  description: "Seu José não respondeu à pulseira.",
  steps: [
    { id: "s1", title: "14h33 · WhatsApp para Maria", detail: "Enviado, sem resposta", state: "done" },
    { id: "s2", title: "14h35 · 2 min sem resposta", detail: "Passou para o próximo", state: "done" },
    { id: "s3", title: "Agora · Ligando para Pedro", detail: "Ligação em andamento", state: "current" },
    { id: "s4", title: "Depois · Orientar SAMU 192", detail: "Se ninguém confirmar", state: "next" },
  ],
};

export interface AllClearSummary {
  status: string;
  title: string;
  summary: string;
  meta: string;
  /** Fictional number for the demo call button. */
  phone: string;
}

export const allClear: AllClearSummary = {
  status: "Sem alertas hoje",
  title: "Tudo bem com o Seu José",
  summary:
    "Acordou no horário de sempre e mandou 3 recados. Disse que está meio tonto, e o remédio da pressão está acabando. Vale ligar para ele à tarde.",
  meta: "Resumo do agente às 15h",
  phone: "+5511987650000",
};

export type DayEventTone = "urgent" | "default" | "muted";

export interface DayEvent {
  id: string;
  time: string;
  text: string;
  tone: DayEventTone;
  /** Only listed while the alert is active. */
  alertOnly?: boolean;
}

export const dayEvents: DayEvent[] = [
  { id: "e-1432", time: "14h32", text: "Possível queda, sem resposta", tone: "urgent", alertOnly: true },
  { id: "e-1250", time: "12h50", text: "Almoçou e descansou", tone: "default" },
  { id: "e-1105", time: "11h05", text: 'Recado: "Tô meio tonto hoje"', tone: "default" },
  { id: "e-1040", time: "10h40", text: "Recado: consulta remarcada para quinta", tone: "default" },
  { id: "e-0912", time: "9h12", text: "Recado: remédio da pressão acabando", tone: "default" },
  { id: "e-0720", time: "7h20", text: "Saiu da cama, no horário de sempre", tone: "muted" },
];

export interface AgentTask {
  id: string;
  label: string;
  /** Who took it; null means nobody yet. */
  owner: string | null;
}

export interface AgentSummary {
  title: string;
  summary: string;
  lastMessage: { time: string; text: string } | null;
  tasks: AgentTask[];
}

export const agentSummary: AgentSummary = {
  title: "Agente da família",
  summary: "3 recados hoje. 2 coisas precisam de alguém.",
  lastMessage: { time: "11h05", text: '"Tô meio tonto hoje"' },
  tasks: [
    { id: "t-remedio", label: "Remédio da pressão", owner: null },
    { id: "t-consulta", label: "Consulta de quinta, 15h", owner: "Maria" },
  ],
};

export interface InsightRow {
  id: string;
  label: string;
  status: { tone: StatusTone; label: string };
}

export interface WeeklyInsights {
  title: string;
  highlight: { value: number; suffix: string; text: string };
  rows: InsightRow[];
}

export const weeklyInsights: WeeklyInsights = {
  title: "Insights da semana",
  highlight: {
    value: 3,
    suffix: "×",
    text: "tontura esta semana, quase sempre logo depois de levantar.",
  },
  rows: [
    { id: "i-remedio", label: "Remédio acaba até quarta", status: { tone: "pending", label: "Sem responsável" } },
    { id: "i-sono", label: "Acordou no horário 6 de 7 dias", status: { tone: "resolved", label: "Normal" } },
  ],
};
