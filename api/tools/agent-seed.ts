// Fills the database with a week of fictional listening data for Seu José, so the family agent (web and WhatsApp)
// has something to talk about and chart. Local use only: synthetic data, nothing is sent to anyone.
//
//   MONGODB_URI=mongodb://127.0.0.1:27555/nolie pnpm exec tsx tools/agent-seed.ts [person_seu_jose]
//
// Safe to run again: every row has a fixed id and is skipped when it already exists.
import { Store } from "../src/voice/store.js";

const personId = process.argv[2] ?? "person_seu_jose";
const uri = process.env.MONGODB_URI;
if (!uri) { console.error("Set MONGODB_URI"); process.exit(1); }

const store = await Store.connect(uri);
const now = Date.now();
const ago = (days: number, hour: number) => { const d = new Date(now - days * 86_400_000); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
const ahead = (days: number, hour: number) => { const d = new Date(now + days * 86_400_000); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };

const events: Array<[number, number, string, string]> = [
  // [days ago, UTC hour, type, what he said]
  [6, 12, "pain", "Tô com dor na barriga de novo."],
  [5, 13, "symptom", "Tô meio tonto hoje."],
  [5, 18, "pain", "A barriga tá doendo."],
  [4, 11, "cough", "Tô tossindo desde ontem."],
  [4, 15, "pain", "Dói a barriga quando eu levanto."],
  [3, 12, "pain", "Tô com dor na barriga outra vez."],
  [3, 17, "pain", "Doeu a barriga de novo agora."],
  [3, 21, "pain", "A dor na barriga voltou."],
  [2, 13, "symptom", "Fiquei tonto quando levantei."],
  [2, 16, "medication_out", "O remédio da pressão tá acabando."],
  [1, 12, "cough", "A tosse não passa."],
  [1, 19, "pain", "Dor no joelho hoje."],
  [0, 11, "medication_missed", "Esqueci o remédio da manhã."],
];
for (const [i, [d, h, type, quote]] of events.entries()) {
  const id = `ev_seed_${i}`;
  if (await store.getEvent(id)) continue;
  await store.insertEvent({ id, utterance_id: `ut_seed_${i}`, elder_id: personId, type, raw_quote: quote, confidence: 0.92, urgent: false,
    details: type.startsWith("medication") ? { medication: "Losartana 50 mg" } : {}, status: "confirmed", occurred_at: ago(d, h) });
}

const apptDay = ahead(3, 17);
if (!(await store.getAppointment("ap_seed_1"))) await store.insertAppointment({ id: "ap_seed_1", elder_id: personId, title: "Cardiologista, Dra. Helena", starts_at: apptDay, source_event_id: null, created_at: ago(2, 14) });
if (!(await store.getAppointment("ap_seed_2"))) await store.insertAppointment({ id: "ap_seed_2", elder_id: personId, title: "Exame de sangue", starts_at: ahead(6, 11), source_event_id: null, created_at: ago(1, 14) });

const todos = [
  { id: "td_seed_1", text: "Comprar remédio da pressão (Losartana 50 mg)", kind: "buy_medication" },
  { id: "td_seed_2", text: "Marcar exame de sangue", kind: "schedule_exam" },
  { id: "td_seed_3", text: "Levar o Seu José na cardiologista", kind: "appointment" },
];
const existing = new Set((await store.todosOf(personId)).map((t) => t.id));
for (const t of todos) if (!existing.has(t.id)) await store.insertTodo({ ...t, elder_id: personId, source_event_id: null, created_at: ago(1, 15) });

await store.close();
console.log(`seeded ${events.length} events, 2 appointments, ${todos.length} tasks for ${personId}`);
