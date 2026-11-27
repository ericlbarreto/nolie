/**
 * Prints the WhatsApp messages with sample data (nothing is created or stored), and with --send also sends the two family messages
 * to ONE number through the Meta Cloud API. Secrets only from the environment: WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, TEST_TO.
 * Run: npx tsx tools/preview-messages.ts          (print only)
 *      npx tsx tools/preview-messages.ts --send   (also send the consulta and the remedio message, prefixed with [TESTE])
 */
import { buildCheckerText, buildFamilyMessage } from "../src/voice/engine.js";
import { maskPhone, metaWhatsAppNotifier } from "../src/voice/whatsapp-notifier.js";

const elder = { id: "e1", name: "Seu José" } as never;
const act = (kind: string, result: unknown) => ({ kind, status: "done", result }) as never;
const ev = (type: string, quote: string, held = false) => ({ id: "ev1", type, raw_quote: quote, held }) as never;

const consulta = buildFamilyMessage(elder, ev("appointment", "Tenho consulta com o cardiologista na quarta-feira às três da tarde."), { when_iso: "2026-12-02T15:00:00-03:00", specialty: "cardiologista" },
  [act("calendar", { label: "Qua 15h", ics: "/x.ics" }), act("google_calendar", { link: "https://www.google.com/calendar/event?eid=abc123" })], "https://nolie.example");

const remedio = buildFamilyMessage(elder, ev("medication_out", "Preciso comprar meu remédio de pressão que acabou."), { alias: "o da pressão", medication_name: "Losartana", medication_dose: "50 mg" },
  [act("price_quote", {
    source: "web", found_at: "2026-11-27T15:10:00Z",
    offers: [
      { store: "Farmácia Indiana", price_brl: 2.99, url: "https://www.farmaciaindiana.com.br/losart-pot-50mg-30cpr-ems/p" },
      { store: "Drogal", price_brl: 3.49, url: "https://www.drogal.com.br/losartana-potassica-50mg-ems-30-comprimidos-revestidos/p" },
      { store: "Pague Menos", price_brl: 3.79, url: "https://www.paguemenos.com.br/losartana-potassica-50mg-com-30-comprimidos/p" },
    ],
    pharmacies: [
      { name: "Pague Menos", address: "Avenida Conselheiro Aguiar, 4074", distance_m: 281, route_url: "https://www.google.com/maps/dir/?api=1&destination=-8.1235,-34.8988" },
      { name: "Drogasil", address: "Rua Ernesto de Paula Santos, 451", distance_m: 469, route_url: "https://www.google.com/maps/dir/?api=1&destination=-8.1245,-34.9012" },
    ],
  }), act("todo", { text: "Comprar remédio da pressão (Losartana 50 mg)" })], "https://nolie.example");

const conferir = buildCheckerText("Seu José", ev("appointment_to_schedule", "Eu preciso marcar meu médico, sexta-feira, quatro horas da tarde", true), {}, "https://nolie.example/api/voice/c/chk_abc123", false,
  ["criar a tarefa", "avisar a família"]);

const show = (t: string, text: string) => console.log(`\n──────── ${t} (${text.length} caracteres) ────────\n${text}`);
show("CONSULTA", consulta); show("REMÉDIO", remedio); show("CONFERÊNCIA", conferir);

if (process.argv.includes("--send")) {
  const to = process.env.TEST_TO, token = process.env.WHATSAPP_ACCESS_TOKEN, id = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!to || !token || !id) { console.error("missing TEST_TO / WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID"); process.exit(2); }
  const n = metaWhatsAppNotifier({ accessToken: token, phoneNumberId: id, allowTo: [to], maxSends: 2, prefix: "🧪 [TESTE]", log: (m) => console.log(m) });
  for (const [i, t] of [consulta, remedio].entries()) console.log(`mensagem ${i + 1} para ${maskPhone(to)}:`, JSON.stringify(await n.send({ name: "teste", phone: to }, t)));
}
