import { z } from "zod";

/** What the voice side reports when it hears a symptom. */
export const symptomAlertSchema = z.object({
  person_id: z.string().min(1),
  /** Short name, for example "tontura" or "dor no peito". */
  symptom: z.string().min(1).max(80),
  detail: z.string().max(200).optional(),
});
export type SymptomAlert = z.infer<typeof symptomAlertSchema>;

/** The week in numbers, built by whoever has the data (the voice side and the incident history). */
export const weeklySummarySchema = z.object({
  person_id: z.string().min(1),
  /** Both dates as shown to the family, for example "10/11" and "16/11". */
  period_start: z.string().min(1).max(10),
  period_end: z.string().min(1).max(10),
  falls: z.number().int().min(0),
  false_alarms: z.number().int().min(0),
  symptoms: z.array(z.object({ name: z.string().min(1).max(80), count: z.number().int().min(1) })).max(10),
  /** One calm sentence about the week, optional. */
  note: z.string().max(200).optional(),
});
export type WeeklySummary = z.infer<typeof weeklySummarySchema>;

/** WhatsApp template parameters cannot hold line breaks, so the summary is one line separated by " · ". */
export function weeklySummaryText(summary: WeeklySummary): string {
  const parts = [
    summary.falls === 0 ? "nenhuma queda" : `${summary.falls} ${summary.falls === 1 ? "queda" : "quedas"}`,
    summary.false_alarms === 0
      ? "nenhum alarme falso"
      : `${summary.false_alarms} ${summary.false_alarms === 1 ? "alarme falso" : "alarmes falsos"}`,
    summary.symptoms.length === 0
      ? "nenhum sintoma relatado"
      : summary.symptoms.map((s) => `${s.name} (${s.count}x)`).join(", "),
  ];
  if (summary.note) parts.push(summary.note);
  return parts.join(" · ");
}
