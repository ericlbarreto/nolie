import type { ChannelAdapter, SendResult } from "../types.js";
import { normalizePhone } from "./phone.js";

export interface TwilioCallConfig {
  accountSid: string;
  authToken: string;
  /** The Twilio number the call comes from, in international format. */
  from: string;
  /** Public address of this server, without a trailing slash. Twilio calls it back. */
  publicBaseUrl: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What the caregiver hears, and the key that confirms (TwiML, Twilio's call script). */
export function buildCallTwiml(options: { personName: string; locationText: string; gatherUrl: string }): string {
  const speech = escapeXml(
    `Atenção. ${options.personName} pode ter caído, ${options.locationText}. ` +
      `Se você vai atender agora, aperte 1.`,
  );
  return (
    `<Response>` +
    `<Gather input="dtmf" numDigits="1" timeout="10" method="POST" action="${escapeXml(options.gatherUrl)}">` +
    `<Say language="pt-BR">${speech}</Say>` +
    `</Gather>` +
    `<Say language="pt-BR">Não recebemos resposta. Vamos avisar outra pessoa.</Say>` +
    `</Response>`
  );
}

/** Places a real phone call through Twilio. Replaces the simulated `phone_call` adapter. */
export function createTwilioCallAdapter(config: TwilioCallConfig): ChannelAdapter {
  const doFetch = config.fetch ?? fetch;
  const base = config.publicBaseUrl.replace(/\/$/, "");
  return {
    channel: "phone_call",
    async send(step, context): Promise<SendResult> {
      const to = normalizePhone(context.caregiver.phone);
      if (!to) {
        return { status: "failed", detail: `Telefone de ${context.caregiver.name} fora do formato internacional (+55...)` };
      }
      const query = `incident=${encodeURIComponent(context.incident.id)}&order=${step.order}`;
      const body = new URLSearchParams({
        To: to,
        From: config.from,
        // Trial accounts refuse inline TwiML and any parameter beyond To, From, Url and StatusCallback:
        // Twilio fetches the script from here (the `twiml` webhook) and reports the end of the call (POST, "completed").
        Url:
          `${base}/api/webhooks/twilio/voice/twiml?${query}` +
          `&name=${encodeURIComponent(context.person.display_name)}&loc=${encodeURIComponent(context.locationText)}`,
        StatusCallback: `${base}/api/webhooks/twilio/voice/status?${query}`,
      });
      const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64");
      try {
        const response = await doFetch(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Calls.json`, {
          method: "POST",
          headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });
        const json = (await response.json().catch(() => ({}))) as { sid?: string; message?: string };
        if (!response.ok) {
          return { status: "failed", detail: `Twilio recusou a ligação: ${json.message ?? response.status}` };
        }
        return { status: "sent", provider_ref: json.sid, detail: `Ligando para ${context.caregiver.name}` };
      } catch (error) {
        return { status: "failed", detail: `Erro ao ligar para ${context.caregiver.name}: ${String(error)}` };
      }
    },
  };
}
