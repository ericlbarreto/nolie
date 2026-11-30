import type { SceneDetail, SceneStep } from "./model";

/** EXAMPLE data for the six layouts (dev gallery `/dev/cenas` only). Fictional people, prices and places. */

const T0 = "2026-11-30T22:58:00.000Z";
const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
const s = (id: string, kind: string, label: string, start: number, end: number | null, status = "done", result: Record<string, unknown> | null = null, summary: string | null = null): SceneStep =>
  ({ id, kind, label, status, created_at: at(start), started_at: at(start), finished_at: end === null ? null : at(end), result, summary });
const none = { medication: null, exam: null, when: null, body_part: null, symptom: null };
const family = { recipients: [{ name: "Maria", status: "sent" }, { name: "Ana", status: "sent" }] };

export const SCENE_FIXTURES: Array<{ name: string; detail: SceneDetail }> = [
  {
    name: "Remédio · Dipirona acabou",
    detail: {
      id: "fx-remedio", type: "medication_out", status: "done", heard_at: T0, transcript: "Olha, Dipirona acabou.",
      understood: { ...none, medication: { name: "Dipirona", dose: null, alias: null, suggested: null } },
      plan: { source: "agent", steps: [
        s("p", "price_quote", "Buscar preços", 900, 8200, "done", { prices_ms: 7300, pharmacies_ms: 2600,
          offers: [{ store: "Drogasil", price_brl: 2.99, url: "https://www.drogasil.com.br/x" }, { store: "Droga Raia", price_brl: 2.99, url: "https://www.drogaraia.com.br/x" }, { store: "Pense Farma", price_brl: 3.19, url: "https://www.pensefarma.com.br/x" }],
          pharmacies: [{ name: "Drogasil", distance_m: 450 }, { name: "Pague Menos", distance_m: 800 }, { name: "Droga Raia", distance_m: 1200 }] }),
        s("t", "todo", "Tarefa da família", 900, 1600, "done", { text: "Comprar Dipirona" }),
        s("w", "whatsapp", "Avisar a família", 8300, 10800, "done", family, "Seu José avisou que a Dipirona acabou. Achei 3 ofertas, a mais barata na Drogasil por R$ 2,99, e criei a tarefa “Comprar Dipirona”."),
      ] },
    },
  },
  {
    name: "Consulta · tudo certo",
    detail: {
      id: "fx-consulta", type: "appointment", status: "done", heard_at: T0, transcript: "Preciso marcar um cardiologista amanhã, às onze da manhã.",
      understood: { ...none, when: { iso: "2026-12-01T11:00:00-03:00", text: "amanhã, às onze da manhã", assumed: false } },
      plan: { source: "agent", steps: [
        s("c", "calendar", "Agenda da Nolie", 700, 1500, "done", { starts_at: "2026-12-01T11:00:00-03:00", reminders: [{ at: "2026-11-30T21:00:00-03:00", channel: "whatsapp", label: "Véspera, 21h · WhatsApp" }, { at: "2026-12-01T08:00:00-03:00", channel: "band", label: "No dia, 8h · pulseira" }] }),
        s("g", "google_calendar", "Google Agenda", 1500, 4200, "done", { link: "https://calendar.google.com" }),
        s("r", "reminder", "Lembretes", 1500, 2200, "done", null, "3 lembretes agendados"),
        s("w", "whatsapp", "Avisar a família", 4300, 8800, "done", family, "Seu José tem cardiologista amanhã, 11h. Quem leva?"),
      ] },
    },
  },
  {
    name: "Consulta · faltou a hora",
    detail: {
      id: "fx-hora", type: "appointment", status: "done", heard_at: T0, transcript: "Eu marquei segunda-feira, dia trinta.",
      understood: { ...none, when: { iso: null, text: "segunda-feira, dia trinta", assumed: false } },
      ask: { id: "a1", kind: "hour", question: "Que horas é a consulta?", status: "answered", answer: "Às duas da tarde.", answered_at: at(5200), day: "2026-11-30" },
      plan: { source: "agent", steps: [
        s("c", "calendar", "Agenda da Nolie", 5400, 6200),
        s("g", "google_calendar", "Google Agenda", 6200, 8000),
        s("w", "whatsapp", "WhatsApp de Maria e Ana", 8000, 9600, "done", family),
      ] },
    },
  },
  {
    name: "Consulta · precisa conferir",
    detail: {
      id: "fx-conferir", type: "appointment_to_schedule", status: "pending", held: true, heard_at: T0, transcript: "Tu foi no dentista essa semana ou tu esqueceu de marcar?",
      understood: none,
      interpretations: [
        { id: "a", title: "O dentista ainda não foi marcado", sub: "Criar tarefa para alguém marcar e lembrar amanhã.", kind: "event", steps: [{ title: "Criar a tarefa", sub: "“Marcar dentista” no painel da família" }, { title: "Agendar o lembrete", sub: "Para Maria, amanhã às 9h" }, { title: "Avisar a família", sub: "Resumo no WhatsApp de Maria e Ana" }] },
        { id: "b", title: "Ele já foi ao dentista", sub: "Só registrar no histórico de saúde do Seu José.", kind: "record", steps: [{ title: "Registrar", sub: "No histórico de saúde" }] },
        { id: "c", title: "Não é nada", sub: "Era outra pessoa conversando. Descartar sem avisar ninguém.", kind: "nothing", steps: [] },
      ],
      plan: { source: "rules", steps: [] },
    },
  },
  {
    name: "Saúde · pedido de socorro",
    detail: {
      id: "fx-socorro", type: "urgent", urgent: true, status: "done", heard_at: T0, transcript: "Socorro, eu caí, me ajuda!",
      understood: none,
      incident: { id: "i1", type: "sos", status: "resolved", opened_at: at(400), calls: [{ name: "Maria", channel: "whatsapp_message", status: "sent", at: at(21000) }, { name: "Pedro", channel: "phone_call", status: "answered", at: at(26000) }] },
      falls_7d: [{ at: at(-2 * 86400000), type: "fall" }, { at: at(-4 * 86400000), type: "fall" }, { at: at(0), type: "sos" }],
      plan: { source: "rules", steps: [] },
    },
  },
  {
    name: "Saúde · muita dor",
    detail: {
      id: "fx-dor", type: "pain", status: "done", heard_at: T0, transcript: "Ai, tô com muita dor, tô com muita dor.",
      understood: none, call_reason: "yes",
      ask: { id: "a2", kind: "call_family", question: "Quer que eu chame alguém?", status: "answered", answer: "Sim", answered_at: at(6000) },
      plan: { source: "rules", steps: [s("w", "whatsapp", "Chamar a família", 6200, 9000, "done", family, "Seu José disse que está com muita dor e pediu que chamassem alguém.")] },
    },
  },
];
