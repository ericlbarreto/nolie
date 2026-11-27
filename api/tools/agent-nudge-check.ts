// Manual check of the proactive agent: what it would say, and to whom, for a SYNTHETIC week.
//
//   pnpm --filter @nolie/api agent-nudge-check [--now <ISO>]           dry run: prints the nudges and the policy decision, sends nothing
//   pnpm --filter @nolie/api agent-nudge-check --now <ISO> --send      also sends the FIRST composed text to TEST_TO (a real phone)
//
// It runs the real `detect` and `compose` over data built in memory: three pains about the same body part in the last
// 7 days and one open medicine task. It does not read the API or the database. `--now` defaults to the current time;
// the policy is the default one (quiet 22:00 to 07:00 in São Paulo, 3 a day, a caregiver who has not opted in to WhatsApp gets the feed only).
//
//   WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID   required for --send
//   WHATSAPP_API_VERSION                               optional, default v21.0
//   TEST_TO                                            the one number that may receive it (E.164); needed for --send
//
// The send goes through the same gateway as the server, with an allow-list of TEST_TO alone, a cap of one message and the
// prefix "[TESTE]". Exit codes: 0 ok, 1 the send failed or --now is not a date, 2 --send without credentials or without TEST_TO.

import { pathToFileURL } from "node:url";
import { metaGateway } from "../src/agent/channels/whatsapp/gateway.js";
import { maskPhone } from "../src/agent/channels/whatsapp/phone.js";
import type { AgentData } from "../src/agent/data.js";
import { compose } from "../src/agent/proactive/compose.js";
import { decide, type PolicyConfig } from "../src/agent/proactive/policy.js";
import { detect } from "../src/agent/proactive/triggers.js";
import type { EventRow } from "../src/voice/store.js";

export const DEFAULT_POLICY: PolicyConfig = { enabled: true, quietStartHour: 22, quietEndHour: 7, maxPerDay: 3 };

/** A week built in memory: three pains in the abdomen (1, 2 and 3 days before `now`) and a medicine that ran out 30 h before, with its task still open. */
export function syntheticData(now: Date): AgentData {
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  const row = (id: string, type: string, quote: string, hoursAgo: number, details: Record<string, unknown> = {}): EventRow => ({
    id, utterance_id: `u_${id}`, elder_id: "demo", type, raw_quote: quote, confidence: 0.9, urgent: false, details, status: "done", occurred_at: at(hoursAgo), seq: 1,
  });
  const events = [
    row("e1", "pain", "Tô com dor na barriga", 72, { body_part: "barriga" }),
    row("e2", "pain", "Dor na barriga de novo", 48, { body_part: "barriga" }),
    row("e3", "pain", "A dor na barriga voltou", 24, { body_part: "barriga" }),
    row("e4", "medication_out", "O remédio da pressão tá acabando", 30),
  ];
  return {
    personName: async () => "Seu José",
    events: async (from, to) => events.filter((e) => e.occurred_at >= from && e.occurred_at <= to),
    todos: async () => [{ id: "t1", elder_id: "demo", text: "Comprar remédio da pressão", kind: "buy", done: false, source_event_id: "e4", created_at: at(30), owner_kind: null, owner_id: null }],
    appointments: async () => [],
    week: async () => "3 relatos de dor na barriga.",
    medications: async () => [],
    consultations: async () => [],
    caregiverNames: async () => new Map(),
  };
}

/** What the engine would say at `now` for the synthetic week, and what the default policy decides for a caregiver who has sent nothing today. Pure. */
export async function preview(now: Date): Promise<{ texts: string[]; decision: ReturnType<typeof decide> }> {
  const data = syntheticData(now);
  const person = await data.personName();
  const candidates = await detect(data, now);
  return { texts: candidates.map((c) => compose(c, person)), decision: decide({ cfg: DEFAULT_POLICY, now, sentToday: 0 }) };
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const send = argv.includes("--send");
  const i = argv.indexOf("--now");
  const now = i >= 0 ? new Date(argv[i + 1] ?? "") : new Date();
  if (Number.isNaN(now.getTime())) {
    console.error("--now needs an ISO date, for example 2026-11-23T15:00:00Z.");
    return 1;
  }
  const token = env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const version = env.WHATSAPP_API_VERSION?.trim() || "v21.0";
  const to = env.TEST_TO?.trim();
  if (send && (!token || !phoneNumberId)) {
    console.error("--send needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID. Nothing was sent.");
    return 2;
  }
  if (send && !to) {
    console.error("--send needs TEST_TO (the one number that may receive the message, E.164). Nothing was sent.");
    return 2;
  }

  const { texts, decision } = await preview(now);
  console.log(`Now: ${now.toISOString()}. Synthetic week (in memory), default policy.`);
  console.log(decision.send ? "Policy: a caregiver may be messaged now (the feed always; WhatsApp only for who opted in)." : `Policy: nothing would go now (${decision.reason}${decision.defer ? ", it waits" : ""}).`);
  if (texts.length === 0) console.log("No nudge for this week.");
  texts.forEach((t, n) => console.log(`Nudge ${n + 1}: ${t}`));

  if (!send) {
    console.log(`Dry run: would send the first nudge to ${to ? maskPhone(to) : "TEST_TO (not set)"}. Use --send to send it.`);
    return 0;
  }
  if (texts.length === 0) {
    console.error("Nothing to send for this --now.");
    return 1;
  }
  const gateway = metaGateway({ accessToken: token!, phoneNumberId: phoneNumberId!, apiVersion: version, allowTo: [to!], maxSends: 1, prefix: "[TESTE]", log: (m) => console.log(m) });
  const result = await gateway.sendText(to!, texts[0]!);
  if (!result.ok) {
    console.error(`Send failed: ${result.error}`);
    return 1;
  }
  console.log(`Sent to ${maskPhone(to!)}.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
