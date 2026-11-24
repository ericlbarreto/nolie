import type { ChannelAdapter, SendResult } from "../types.js";
import { normalizePhone } from "./phone.js";

export interface TwilioWhatsAppConfig {
  accountSid: string;
  authToken: string;
  /** The WhatsApp sender, with or without the `whatsapp:` prefix. The sandbox number works for a demo. */
  from: string;
  /** Public address of this server, without a trailing slash. Twilio reports delivery there. */
  publicBaseUrl: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

/** Twilio addresses WhatsApp numbers as `whatsapp:+5511...`. */
export const toWhatsAppAddress = (phone: string): string => (phone.startsWith("whatsapp:") ? phone : `whatsapp:${phone}`);

const clock = (date: Date) =>
  new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(date);

/** The alert as free text. Inside the 24 h window the sandbox allows it, with no approved template. */
export function buildWhatsAppText(options: {
  personName: string;
  locationText: string;
  locationLink?: string;
  time: string;
}): string {
  const lines = [
    `Nolie: ${options.personName} pode ter caído, ${options.locationText} (${options.time}).`,
    options.locationLink ? `Mapa: ${options.locationLink}` : undefined,
    `Verifique se está tudo bem. Se você vai atender, ligue para ela ou responda a ligação do Nolie.`,
  ];
  return lines.filter(Boolean).join("\n");
}

/** Sends the fall alert as a WhatsApp message through Twilio. An alternative to the Meta Cloud API adapter. */
export function createTwilioWhatsAppAdapter(config: TwilioWhatsAppConfig): ChannelAdapter {
  const doFetch = config.fetch ?? fetch;
  const base = config.publicBaseUrl.replace(/\/$/, "");
  return {
    channel: "whatsapp_message",
    async send(step, context): Promise<SendResult> {
      const to = normalizePhone(context.caregiver.phone);
      if (!to) {
        return { status: "failed", detail: `Telefone de ${context.caregiver.name} fora do formato internacional (+55...)` };
      }
      const query = `incident=${encodeURIComponent(context.incident.id)}&order=${step.order}`;
      const body = new URLSearchParams({
        To: toWhatsAppAddress(to),
        From: toWhatsAppAddress(config.from),
        Body: buildWhatsAppText({
          personName: context.person.display_name,
          locationText: context.locationText,
          locationLink: context.locationLink,
          time: clock(context.at),
        }),
        StatusCallback: `${base}/api/webhooks/twilio/whatsapp/status?${query}`,
      });
      const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64");
      try {
        const response = await doFetch(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`, {
          method: "POST",
          headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });
        const json = (await response.json().catch(() => ({}))) as { sid?: string; message?: string };
        if (!response.ok) {
          return { status: "failed", detail: `Twilio recusou o WhatsApp para ${context.caregiver.name}: ${json.message ?? response.status}` };
        }
        return { status: "sent", provider_ref: json.sid, detail: `WhatsApp enviado para ${context.caregiver.name}` };
      } catch (error) {
        return { status: "failed", detail: `Erro ao enviar WhatsApp para ${context.caregiver.name}: ${String(error)}` };
      }
    },
  };
}
