// Creates the WhatsApp message templates the agent uses outside the 24 h window.
//
//   pnpm --filter @nolie/api agent-templates            dry run: prints the payload, calls nothing
//   pnpm --filter @nolie/api agent-templates --create   posts it to Meta (creates real templates, which then wait for approval)
//
// Settings come from the environment only. Nothing secret is printed.
//   WHATSAPP_ACCESS_TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID   required for --create (the WABA id, not the phone number id)
//   WHATSAPP_API_VERSION                                   optional, default v21.0
// Exit codes: 0 ok (or a dry run), 1 Meta refused or could not be reached, 2 --create without credentials.

import { pathToFileURL } from "node:url";

export const TEMPLATE_NAME = "agente_novidade";
export const TEMPLATE_BODY = "Nolie informa: {{1}} Se quiser, responda esta mensagem para conversar com o agente.";
export const TEMPLATE_EXAMPLE = "Seu José falou de dor 3 vezes nesta semana.";

export const CLARIFY_TEMPLATE_NAME = "agente_pergunta";
export const CLARIFY_TEMPLATE_BODY = "Nolie precisa conferir uma coisa: {{1}} Responda esta mensagem.";
export const CLARIFY_TEMPLATE_EXAMPLE = "Preciso conferir uma coisa: ele disse “Faltou o remédio”. Qual remédio é? 1) Losartana 50 mg 2) Outro. Responda com o número.";

export interface TemplatePayload {
  name: string;
  language: string;
  category: "UTILITY";
  components: { type: "BODY"; text: string; example: { body_text: string[][] } }[];
}

/** The template as Meta's `message_templates` endpoint takes it. Pure: no environment, no network. */
export function buildTemplatePayload(): TemplatePayload {
  return {
    name: TEMPLATE_NAME,
    language: "pt_BR",
    category: "UTILITY",
    components: [{ type: "BODY", text: TEMPLATE_BODY, example: { body_text: [[TEMPLATE_EXAMPLE]] } }],
  };
}

/** The clarification question template, same shape. */
export function buildClarifyPayload(): TemplatePayload {
  return {
    name: CLARIFY_TEMPLATE_NAME,
    language: "pt_BR",
    category: "UTILITY",
    components: [{ type: "BODY", text: CLARIFY_TEMPLATE_BODY, example: { body_text: [[CLARIFY_TEMPLATE_EXAMPLE]] } }],
  };
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const create = argv.includes("--create");
  const payloads = [buildTemplatePayload(), buildClarifyPayload()];
  console.log(JSON.stringify(payloads, null, 2));
  if (!create) {
    console.log("Dry run: nothing was sent. Use --create to create these templates at Meta.");
    return 0;
  }
  const token = env.WHATSAPP_ACCESS_TOKEN?.trim();
  const waba = env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
  const version = env.WHATSAPP_API_VERSION?.trim() || "v21.0";
  if (!token || !waba) {
    console.error("--create needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID. Nothing was sent.");
    return 2;
  }
  let code = 0;
  for (const payload of payloads) {
    try {
      const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(waba)}/message_templates`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; status?: string; error?: { code?: number; message?: string } };
      if (!res.ok) {
        console.error(`Meta refused ${payload.name} (HTTP ${res.status}, code ${json.error?.code ?? "?"}): ${json.error?.message ?? "no message"}`);
        code = 1;
        continue;
      }
      console.log(`Created ${payload.name}: id ${json.id ?? "?"}, status ${json.status ?? "?"}. Wait for the approval before using it on WhatsApp.`);
    } catch (error) {
      console.error(`Could not reach Meta for ${payload.name} (${error instanceof Error ? error.name : "error"}).`);
      code = 1;
    }
  }
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
