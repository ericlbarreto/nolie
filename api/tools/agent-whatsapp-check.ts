// Manual check of the WhatsApp channel of the family agent, against the real Meta Cloud API.
//
//   pnpm --filter @nolie/api agent-whatsapp-check           dry run: reads the sender number from Meta (read only) and sends nothing
//   pnpm --filter @nolie/api agent-whatsapp-check --send    also sends ONE test message to TEST_TO
//
// Settings come from the environment only (for example `set -a; source api/.env.real; set +a`). Nothing secret is printed.
//   WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID   required
//   WHATSAPP_API_VERSION                               optional, default v21.0
//   TEST_TO                                            the one number that may receive the test (E.164, for example +5511999999999); needed for --send
//
// The send goes through the same gateway as the server, with an allow-list of TEST_TO alone, a cap of one message and
// the prefix "[TESTE]". Exit codes: 0 ok (or a dry run without credentials), 1 a check failed, 2 --send without credentials or without TEST_TO.
// With credentials set, even the dry run makes one read-only request to the Graph API.

import { pathToFileURL } from "node:url";
import { metaGateway } from "../src/agent/channels/whatsapp/gateway.js";
import { maskPhone } from "../src/agent/channels/whatsapp/phone.js";

export const TEST_MESSAGE = "Teste do agente Nolie: se você leu isto, o canal de saída funciona. Responda com uma pergunta, por exemplo: como foi a semana?";

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const send = argv.includes("--send");
  const token = env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const version = env.WHATSAPP_API_VERSION?.trim() || "v21.0";
  const to = env.TEST_TO?.trim();

  if (!token || !phoneNumberId) {
    if (send) {
      console.error("--send needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID. Nothing was sent.");
      return 2;
    }
    console.log("Dry run only: set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID to check the sender number. Nothing was sent.");
    return 0;
  }
  if (send && !to) {
    console.error("--send needs TEST_TO (the one number that may receive the test message, E.164). Nothing was sent.");
    return 2;
  }

  // Read only: which number is behind the id.
  console.log("Making one read-only Graph API request (GET phone number).");
  try {
    const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { display_phone_number?: string; verified_name?: string; error?: { code?: number; message?: string } };
    if (!res.ok) {
      console.error(`Meta refused the read (HTTP ${res.status}, code ${json.error?.code ?? "?"}). Check the token and the phone number id.`);
      return 1;
    }
    console.log(`Sender: ${json.display_phone_number ?? "?"} (${json.verified_name ?? "no verified name"})`);
  } catch (error) {
    console.error(`Could not reach Meta (${error instanceof Error ? error.name : "error"}).`);
    return 1;
  }

  if (!send) {
    console.log(`Dry run: would send one message to ${to ? maskPhone(to) : "TEST_TO (not set)"}. Use --send to send it.`);
    return 0;
  }

  const gateway = metaGateway({ accessToken: token, phoneNumberId, apiVersion: version, allowTo: [to!], maxSends: 1, prefix: "[TESTE]", log: (m) => console.log(m) });
  const result = await gateway.sendText(to!, TEST_MESSAGE);
  if (!result.ok) {
    console.error(`Send failed: ${result.error}`);
    return 1;
  }
  console.log(`Sent to ${maskPhone(to!)}. Now answer from that phone with a question and watch the reply arrive.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
