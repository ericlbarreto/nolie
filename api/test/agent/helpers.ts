import type { AgentData } from "../../src/agent/data.js";
import type { EventRow } from "../../src/voice/store.js";

export const NOW = new Date("2026-11-23T15:00:00Z"); // Monday 12:00 in São Paulo

export const ev = (id: string, type: string, quote: string, at: string, extra: Partial<EventRow> = {}): EventRow => ({
  id, utterance_id: `u_${id}`, elder_id: "p1", type, raw_quote: quote, confidence: 0.9, urgent: false, details: {}, status: "done", occurred_at: at, seq: 1, ...extra,
});

export const EVENTS: EventRow[] = [
  ev("e1", "pain", "Tô com dor na barriga", "2026-11-21T14:00:00Z"),
  ev("e2", "pain", "Dor na barriga de novo", "2026-11-22T13:00:00Z"),
  ev("e3", "pain", "A dor na barriga voltou", "2026-11-22T20:00:00Z"),
  ev("e4", "medication_out", "O remédio da pressão tá acabando", "2026-11-23T12:00:00Z"),
  ev("e5", "symptom", "Tô meio tonto", "2026-11-23T13:00:00Z", { held: true, status: "pending" }),
];

export const fakeData = (o: Partial<AgentData> = {}): AgentData => ({
  personName: async () => "Seu José",
  events: async (from, to) => EVENTS.filter((e) => e.occurred_at >= from && e.occurred_at <= to),
  todos: async () => [],
  appointments: async () => [],
  week: async () => "Resumo da semana: 3 relatos de dor.",
  medications: async () => [],
  consultations: async () => [],
  caregiverNames: async () => new Map([["cg_maria", "Maria"]]),
  ...o,
});
