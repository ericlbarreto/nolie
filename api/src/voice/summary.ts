import type { EventRow, Store } from "./store.js";

const spDate = (isoStr: string): string => {
  const d = new Date(new Date(isoStr).getTime() - 3 * 3600_000);
  return d.toISOString().slice(0, 10);
};
const ddmm = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const plural = (n: number, one: string, many: string) => (n === 1 ? `${n} ${one}` : `${n} ${many}`);


/** Resumo SEMANAL FACTUAL: so contagens e datas do que foi dito. Sem causa, sem "normal", sem conselho. */
export async function weeklySummary(store: Store, elderId: string, endYmd?: string, now = new Date()) {
  const end = endYmd ?? spDate(now.toISOString());
  const endDate = new Date(`${end}T00:00:00Z`);
  const startDate = new Date(endDate.getTime() - 6 * 86400_000);
  const start = startDate.toISOString().slice(0, 10);
  const fromIso = `${start}T00:00:00-03:00`;
  const toIso = `${end}T23:59:59-03:00`;

  const rows = (await store.eventsBetween(elderId, new Date(fromIso).toISOString(), new Date(toIso).toISOString()))
    .filter((r) => !(r.held && r.status === "pending")); // fala ainda nao conferida nao entra na contagem

  const byType: Record<string, number> = {};
  const painParts: Record<string, number> = {};
  const symptoms: Record<string, number> = {};
  const byDay: Record<string, Record<string, number>> = {};
  for (let i = 0; i < 7; i++) byDay[new Date(startDate.getTime() + i * 86400_000).toISOString().slice(0, 10)] = {};

  for (const r of rows) {
    byType[r.type] = (byType[r.type] ?? 0) + 1;
    const d = r.details as Record<string, string>;
    if (r.type === "pain") painParts[d.body_part ?? "local não dito"] = (painParts[d.body_part ?? "local não dito"] ?? 0) + 1;
    if (r.type === "symptom" && d.symptom) symptoms[d.symptom] = (symptoms[d.symptom] ?? 0) + 1;
    const day = spDate(r.occurred_at);
    if (byDay[day]) byDay[day][r.type] = (byDay[day][r.type] ?? 0) + 1;
  }

  const parts: string[] = [];
  const pain = byType.pain ?? 0;
  if (pain) {
    const detail = Object.entries(painParts).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} ${n}`).join(", ");
    parts.push(`${plural(pain, "relato de dor", "relatos de dor")} (${detail})`);
  }
  for (const [s, n] of Object.entries(symptoms)) parts.push(plural(n, `relato de ${s}`, `relatos de ${s}`));
  if (byType.cough) parts.push(plural(byType.cough, "relato de tosse", "relatos de tosse"));
  if (byType.medication_out) parts.push(`remédio acabando: ${plural(byType.medication_out, "vez", "vezes")}`);
  if (byType.medication_missed) parts.push(`esqueceu de tomar o remédio: ${plural(byType.medication_missed, "vez", "vezes")}`);
  if (byType.exam_to_schedule) parts.push(plural(byType.exam_to_schedule, "exame para marcar", "exames para marcar"));
  if (byType.appointment_to_schedule) parts.push(plural(byType.appointment_to_schedule, "consulta para marcar", "consultas para marcar"));
  if (byType.appointment) parts.push(plural(byType.appointment, "consulta registrada", "consultas registradas"));
  if (byType.question_for_doctor) parts.push(plural(byType.question_for_doctor, "pergunta para o médico", "perguntas para o médico"));
  if (byType.urgent) parts.push(plural(byType.urgent, "fala de emergência registrada", "falas de emergência registradas"));

  const text = parts.length
    ? `Semana de ${ddmm(start)} a ${ddmm(end)}: ${parts.join("; ")}.`
    : `Semana de ${ddmm(start)} a ${ddmm(end)}: nenhum relato registrado.`;

  return { from: start, to: end, counts: { by_type: byType, pain_by_body_part: painParts, symptoms, by_day: byDay }, text };
}

/** Checklist da consulta: o que ele contou desde a consulta anterior (ou 14 dias), com a frase literal. */
export async function appointmentChecklist(store: Store, appointmentId: string) {
  const ap = await store.getAppointment(appointmentId);
  if (!ap) return null;
  const prev = await store.previousAppointment(ap.elder_id, ap.starts_at_utc);
  const fromMs = prev ? new Date(prev.starts_at_utc).getTime() : new Date(ap.starts_at_utc).getTime() - 14 * 86400_000;
  const toMs = new Date(ap.starts_at_utc).getTime();
  const wanted = ["pain", "symptom", "cough", "medication_out", "medication_missed", "exam_to_schedule", "appointment_to_schedule", "question_for_doctor"];
  const rows = (await store.eventsBetween(ap.elder_id, new Date(fromMs).toISOString(), new Date(toMs).toISOString())).filter((r: EventRow) => {
    const t = new Date(r.occurred_at).getTime();
    if (r.held && r.status === "pending") return false; // ainda nao conferida
    return wanted.includes(r.type) && t >= fromMs && t <= toMs;
  });
  const label: Record<string, string> = {
    pain: "Dor", symptom: "Sintoma", cough: "Tosse", medication_out: "Remédio acabando",
    medication_missed: "Esqueceu o remédio", exam_to_schedule: "Exame para marcar", appointment_to_schedule: "Consulta para marcar", question_for_doctor: "Pergunta ao médico",
  };
  const items = rows.map((r) => {
    const d = r.details as Record<string, string>;
    const extra = d.body_part ?? d.symptom ?? d.alias ?? d.exam_text ?? "";
    return { type: r.type, date: spDate(r.occurred_at), text: `${label[r.type]}${extra ? ` (${extra})` : ""} - ${ddmm(spDate(r.occurred_at))}: "${r.raw_quote}"` };
  });
  const names = ap.caregiver_notes?.length ? await store.caregiverNames(ap.elder_id) : new Map<string, string>();
  const noted = (ap.caregiver_notes ?? []).map((n) => ({ type: "caregiver_note", date: spDate(n.at), text: `Anotação de ${names.get(n.caregiver_id) ?? n.caregiver_id}: ${n.text}` }));
  const todos = (await store.todosOf(ap.elder_id)).filter((t) => !t.done);
  return {
    appointment: ap,
    items: [...items, ...noted],
    pending_todos: todos.map((t) => t.text),
    note: "Lista do que ele contou, com as frases dele. Não é orientação médica.",
  };
}
