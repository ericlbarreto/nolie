/**
 * Sends TWO real WhatsApp test messages (one appointment, one medicine) through the WhatsApp Cloud API (Meta), to ONE number.
 * The texts are the ones the agent already generated (taken from the outbox of the running API).
 * Secrets come from the environment only and are never printed. TEST_TO is the one number (API_URL defaults to http://127.0.0.1:4000).
 *   WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID
 * Run: npx tsx tools/whatsapp-test.ts          (dry run: shows what would be sent)
 *      npx tsx tools/whatsapp-test.ts --send   (sends)
 */
import { maskPhone, metaWhatsAppNotifier } from "../src/voice/whatsapp-notifier.js";

const env = (k: string) => { const v = process.env[k]; if (!v) { console.error(`missing ${k}`); process.exit(2); } return v; };
const to = env("TEST_TO");
const api = process.env.API_URL ?? "http://127.0.0.1:4000";
const send = process.argv.includes("--send");

// 1. read only: do the credentials work
const r = await fetch(`https://graph.facebook.com/v21.0/${env("WHATSAPP_PHONE_NUMBER_ID")}?fields=display_phone_number,verified_name,quality_rating`, { headers: { Authorization: `Bearer ${env("WHATSAPP_ACCESS_TOKEN")}` } });
const j = (await r.json().catch(() => ({}))) as { error?: { message?: string; code?: number }; verified_name?: string; quality_rating?: string };
console.log(`meta number: HTTP ${r.status}${r.ok ? `, ${j.verified_name ?? "?"}, quality ${j.quality_rating ?? "?"}` : ` (${j.error?.code}: ${(j.error?.message ?? "").slice(0, 120)})`}`);
if (!r.ok) process.exit(1);

// 2. the two texts the agent really produced
type Row = { to_name: string; text: string; created_at: string };
const rows = ((await (await fetch(`${api}/api/voice/v1/elders/person_seu_jose/outbox`)).json()) as Row[]).filter((r) => r.to_name === "Maria").sort((a, b) => b.created_at.localeCompare(a.created_at));
const clean = (t: string) => t.replace(/Na agenda do Nolie: sim \(https?:\/\/(localhost|127\.)[^)]*\)\./, "Na agenda do Nolie: sim.");
const consulta = rows.find((r) => /tem consulta/.test(r.text));
const remedio = rows.find((r) => /Ofertas encontradas/.test(r.text) && /Farmácias perto:/.test(r.text));
if (!consulta || !remedio) { console.error("did not find both texts in the outbox"); process.exit(1); }
const msgs = [clean(consulta.text), clean(remedio.text)];
msgs.forEach((m, i) => console.log(`--- message ${i + 1} (${m.length} chars) to ${maskPhone(to)}\n[TESTE] ${m}\n`));
if (!send) { console.log("dry run: nothing sent (use --send)"); process.exit(0); }

// 3. real send, to one number only, at most 2 messages
const n = metaWhatsAppNotifier({ accessToken: env("WHATSAPP_ACCESS_TOKEN"), phoneNumberId: env("WHATSAPP_PHONE_NUMBER_ID"), allowTo: [to], maxSends: 2, prefix: "[TESTE]", log: (m) => console.log(m) });
for (const [i, m] of msgs.entries()) {
  const r = await n.send({ name: "teste", phone: to }, m);
  console.log(`message ${i + 1}:`, r.ok ? `accepted (${r.id})` : `FAILED ${r.error}`);
  if (!r.ok) process.exit(1);
}
console.log("done: 2 messages handed to the provider");
