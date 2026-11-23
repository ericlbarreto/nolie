// A pretend wristband that LISTENS: it "hears" phrases and sends them to the active-listening module, so the
// messages, tasks and insights on the web app fill up without a microphone.
//
//   pnpm --filter @nolie/api fake-listener demo                     the whole demo script, one phrase every few seconds
//   pnpm --filter @nolie/api fake-listener say "O remédio da pressão tá acabando."
//   pnpm --filter @nolie/api fake-listener wav ./fala.wav           send a recording (needs a speech-to-text key on the server)
//   options: --url http://127.0.0.1:4000  --person person_seu_jose  --token <DEMO_TOKEN>
//            --confirm       press "Certo" at once (skips the 10 s correction window)
//            --pause 4       seconds between phrases in `demo`
//
// Everything is synthetic. Nothing is sent to anyone: the messages to the family are only previews unless a real
// WhatsApp provider is configured.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** What an elderly person might say, and what the agent is expected to do (see docs/27-active-listening-api.md). */
export const DEMO_PHRASES: Array<{ say: string; expect: string }> = [
  { say: "O remédio da pressão tá acabando.", expect: "preços + farmácias + tarefa + aviso à família" },
  { say: "Minha consulta ficou pra quinta às três.", expect: "agenda (+ Google Agenda se conectado) + aviso à família" },
  { say: "Tô meio tonto hoje.", expect: "só registra (entra no resumo da semana)" },
  { say: "Tô com dor no joelho de novo.", expect: "só registra" },
  { say: "O doutor pediu exame de sangue.", expect: "tarefa + lembrete amanhã 9h + aviso" },
  { say: "Faltou o remédio.", expect: "ambíguo: fica retido e pede conferência do cuidador" },
];

export interface ListenerOptions {
  url?: string;
  personId?: string;
  token?: string;
  /** Press "Certo" right after each phrase. */
  confirm?: boolean;
}

interface Analysed {
  status: string;
  transcript: string;
  result: { events: Array<{ id: string; type: string; raw_quote: string }>; actions: Array<{ kind: string; status: string }>; ack: { title: string; subtitle: string }; needs_confirmation: boolean } | null;
  error: string | null;
}

export class FakeListener {
  private readonly base: string;
  private readonly personId: string;
  private readonly token?: string;
  private readonly confirm: boolean;

  constructor(o: ListenerOptions = {}) {
    this.base = (o.url ?? "http://127.0.0.1:4000").replace(/\/$/, "");
    this.personId = o.personId ?? "person_seu_jose";
    this.token = o.token;
    this.confirm = o.confirm ?? false;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...extra };
  }

  /** Sends a phrase the way the wristband would (stored at once, analysed in the background) and waits for the result. */
  async say(text: string): Promise<Analysed> {
    const r = await fetch(`${this.base}/api/voice/v1/ingest/text?mode=async`, {
      method: "POST", headers: this.headers({ "content-type": "application/json" }),
      body: JSON.stringify({ elder_id: this.personId, text, source: "fake-listener" }),
    });
    if (!r.ok) throw new Error(`send failed: HTTP ${r.status} ${await r.text()}`);
    return this.finish((await r.json() as { utterance_id: string }).utterance_id);
  }

  /** Sends a recording (WAV, WebM, ...). The server transcribes it, so it needs a speech-to-text key. */
  async wav(path: string): Promise<Analysed> {
    const bytes = readFileSync(path);
    const type = path.endsWith(".webm") ? "audio/webm" : path.endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
    const q = new URLSearchParams({ elder_id: this.personId, source: "fake-listener", trigger: "button", mode: "async" });
    const r = await fetch(`${this.base}/api/voice/v1/ingest/audio?${q}`, { method: "POST", headers: this.headers({ "content-type": type }), body: bytes });
    if (!r.ok) throw new Error(`send failed: HTTP ${r.status} ${await r.text()}`);
    return this.finish((await r.json() as { utterance_id: string }).utterance_id);
  }

  private async finish(id: string): Promise<Analysed> {
    let u: Analysed | undefined;
    for (let i = 0; i < 100; i++) {
      u = await (await fetch(`${this.base}/api/voice/v1/utterances/${id}`, { headers: this.headers() })).json() as Analysed;
      if (u.status === "done" || u.status === "failed") break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!u) throw new Error("no answer");
    if (this.confirm && u.result?.events.length && !u.result.needs_confirmation) {
      for (const e of u.result.events) await fetch(`${this.base}/api/voice/v1/events/${e.id}/confirm`, { method: "POST", headers: this.headers() });
    }
    return u;
  }
}

function describe(u: Analysed): string {
  if (u.status === "failed" || !u.result) return `  ✗ analysis failed: ${u.error ?? "?"}`;
  const kinds = u.result.events.map((e) => e.type).join(", ") || "nothing to note";
  const acts = u.result.actions.map((a) => `${a.kind}:${a.status}`).join(" → ") || "no action";
  return `  ✓ "${u.result.ack.title}" ${u.result.ack.subtitle}\n    understood: ${kinds}\n    plan: ${acts}${u.result.needs_confirmation ? "\n    held: waiting for a caregiver to check" : ""}`;
}

function parseArgs(argv: string[]) {
  const flags = new Map<string, string | true>();
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--") && !["--confirm"].includes(a)) { flags.set(a.slice(2), next); i++; } else flags.set(a.slice(2), true);
    } else rest.push(a);
  }
  return { flags, rest };
}

async function main(): Promise<void> {
  const { flags, rest } = parseArgs(process.argv.slice(2));
  const listener = new FakeListener({
    url: typeof flags.get("url") === "string" ? String(flags.get("url")) : undefined,
    personId: typeof flags.get("person") === "string" ? String(flags.get("person")) : undefined,
    token: typeof flags.get("token") === "string" ? String(flags.get("token")) : process.env.DEMO_TOKEN,
    confirm: flags.has("confirm"),
  });
  const [command, arg] = rest;
  if (command === "say" && arg) {
    console.log(`said: "${arg}"`);
    console.log(describe(await listener.say(arg)));
  } else if (command === "wav" && arg) {
    const u = await listener.wav(arg);
    console.log(`heard: "${u.transcript}"`);
    console.log(describe(u));
  } else if (command === "demo") {
    const pause = Number(flags.get("pause") ?? 4) * 1000;
    for (const p of DEMO_PHRASES) {
      console.log(`\nsaid: "${p.say}"   (expected: ${p.expect})`);
      console.log(describe(await listener.say(p.say)));
      await new Promise((r) => setTimeout(r, pause));
    }
  } else {
    console.error('usage: fake-listener demo | say "<phrase>" | wav <file>   [--url --person --token --confirm --pause]');
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
