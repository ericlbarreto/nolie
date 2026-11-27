/**
 * Runs the same WAV files through several speech-to-text setups and prints what each one heard, so a change can be measured
 * instead of guessed. Keys come from the environment (DEEPGRAM_API_KEY, ELEVENLABS_API_KEY) and are never printed.
 * Run: set -a; . ./.env.voice; set +a; npx tsx tools/stt-compare.ts a.wav b.wav
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { elevenlabsTranscriber } from "../src/voice/providers.js";
import { SPEECH_VOCAB, normalizeTranscript } from "../src/voice/text.js";

const dg = process.env.DEEPGRAM_API_KEY, el = process.env.ELEVENLABS_API_KEY;
const files = process.argv.slice(2);
if (!files.length || !dg) { console.error("usage: stt-compare.ts file.wav ...   (needs DEEPGRAM_API_KEY)"); process.exit(2); }

async function deepgram(audio: Buffer, model: string, terms: string[], opts: Record<string, string> = {}): Promise<string> {
  const q = new URLSearchParams({ model, language: "pt-BR", punctuate: "true", ...opts });
  for (const t of terms) q.append(model.startsWith("nova-3") ? "keyterm" : "keywords", t);
  const r = await fetch(`https://api.deepgram.com/v1/listen?${q}`, { method: "POST", headers: { authorization: `Token ${dg}`, "content-type": "audio/wav" }, body: new Uint8Array(audio) });
  if (!r.ok) return `(HTTP ${r.status})`;
  const j = (await r.json()) as { results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> } };
  return (j.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "").trim();
}

const terms = [...SPEECH_VOCAB.slice(0, 7), "Losartana", "Metformina"];
const variants: Array<[string, (a: Buffer) => Promise<string>]> = [
  ["nova-3 (sem termos)", (a) => deepgram(a, "nova-3", [])],
  ["nova-3 + termos   ", (a) => deepgram(a, "nova-3", terms)],
  ["nova-2 + termos   ", (a) => deepgram(a, "nova-2", terms)],
];
if (el) variants.push(["ElevenLabs scribe", (a) => elevenlabsTranscriber({ apiKey: el }).transcribe(a, { hints: [], mime: "audio/wav" })]);

for (const f of files) {
  const audio = readFileSync(f);
  console.log(`\n== ${basename(f)}`);
  for (const [name, run] of variants) {
    const t0 = Date.now();
    const raw = await run(audio).catch((e) => `(erro ${String(e).slice(0, 60)})`);
    const norm = normalizeTranscript(raw);
    console.log(`  ${name}: "${raw}"${norm !== raw ? `  -> normalizado: "${norm}"` : ""}  [${Date.now() - t0} ms]`);
  }
}
