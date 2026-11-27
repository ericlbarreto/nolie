import { z } from "zod";

/** Enums em ingles na API; o front traduz para portugues. Fonte unica do contrato. */
export const EventType = z.enum([
  "pain",
  "symptom",
  "cough",
  "medication_out", // acabou o estoque / acabando
  "medication_missed", // esqueceu a dose
  "exam_to_schedule",
  "appointment", // consulta com dia e hora
  "appointment_to_schedule", // "preciso marcar o medico": ainda sem data
  "question_for_doctor",
  "urgent", // fala de emergencia: so salva e marca; nenhuma acao desta feature
]);
export type EventType = z.infer<typeof EventType>;

export const ActionKind = z.enum(["price_quote", "whatsapp", "todo", "reminder", "calendar", "google_calendar", "message_doctor", "checker_request"]);
export type ActionKind = z.infer<typeof ActionKind>;

export const ActionStatus = z.enum(["pending", "needs_confirmation", "running", "done", "failed", "cancelled"]);
export type ActionStatus = z.infer<typeof ActionStatus>;

/** O que o extrator (regras ou LLM) devolve. Sem causa, sem diagnostico. */
export const ExtractedEvent = z.object({
  type: EventType,
  /** Trecho LITERAL da transcricao. Evento sem citacao valida e descartado. */
  raw_quote: z.string().min(1),
  confidence: z.number().min(0).max(1),
  urgent: z.boolean().default(false),
  /** pain: parte do corpo dita pelo idoso. */
  body_part: z.string().nullish(),
  /** pain: "strong" | "mild" somente se o idoso usou essas palavras. */
  severity_label: z.enum(["strong", "mild"]).nullish(),
  /** symptom: nome dito (tontura, enjoo...). */
  symptom: z.string().nullish(),
  /** medication_*: como o idoso chamou o remedio ("o da pressao"). */
  medication_text: z.string().nullish(),
  /** exam_to_schedule: "exame de sangue". */
  exam_text: z.string().nullish(),
  /** appointment*: especialidade ou tipo de medico SE o idoso disse ("cardiologista", "dentista"). Nunca inventar. */
  specialty: z.string().nullish(),
  /** appointment: trecho com dia/hora ("quinta as tres"). */
  when_text: z.string().nullish(),
  /** Contexto SOMENTE se o idoso o disse ("depois do almoco"). */
  context: z.string().nullish(),
});
export type ExtractedEvent = z.infer<typeof ExtractedEvent>;

export const Extraction = z.object({
  events: z.array(ExtractedEvent),
});
export type Extraction = z.infer<typeof Extraction>;

export const IngestTextBody = z.object({
  elder_id: z.string().min(1),
  source: z.string().default("watch"),
  trigger: z.enum(["button", "fall_check"]).default("button"),
  recorded_at: z.string().optional(),
  text: z.string(),
  corrects_utterance_id: z.string().optional(),
});
export type IngestTextBody = z.infer<typeof IngestTextBody>;

export interface IngestResponse {
  utterance_id: string;
  transcript: string;
  events: Array<{
    id: string;
    type: EventType;
    raw_quote: string;
    confidence: number;
    urgent: boolean;
    status: "pending" | "confirmed" | "rejected";
    details: Record<string, unknown>;
  }>;
  actions: Array<{ id: string; kind: ActionKind; status: ActionStatus; execute_at: string | null }>;
  urgent: boolean;
  needs_confirmation: boolean;
  /** Segundos que o idoso tem para cortar (B = Corrigir) antes de as acoes rodarem. */
  commit_in_seconds: number;
  ack: { title: string; subtitle: string };
  /** Diagnostico da demo: quem processou e quanto demorou. */
  meta?: { engine?: string; extract_ms?: number; stt_ms?: number; stt_provider?: string };
}
