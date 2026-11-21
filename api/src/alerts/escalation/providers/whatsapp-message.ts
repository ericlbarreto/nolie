import type { ChannelAdapter, SendResult } from "../types.js";
import type { WhatsAppClient } from "./whatsapp-client.js";

export interface WhatsAppMessageOptions {
  client: WhatsAppClient;
  /** Name of the approved template for a fall. Its body takes {{1}} person, {{2}} place, {{3}} time. */
  template: string;
  language?: string;
}

const clock = (date: Date) =>
  new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(date);

/** Sends the fall alert as a WhatsApp template message. Replaces the simulated `whatsapp_message` adapter. */
export function createWhatsAppMessageAdapter(options: WhatsAppMessageOptions): ChannelAdapter {
  return {
    channel: "whatsapp_message",
    async send(step, context): Promise<SendResult> {
      const result = await options.client.sendTemplate({
        to: context.caregiver.phone,
        template: options.template,
        language: options.language ?? "pt_BR",
        params: [
          context.person.display_name,
          context.locationLink ? `${context.locationText} ${context.locationLink}` : context.locationText,
          clock(context.at),
        ],
        callbackData: `${context.incident.id}:${step.order}`,
      });
      if (!result.ok) {
        return { status: "failed", detail: `WhatsApp recusou a mensagem para ${context.caregiver.name}: ${result.error}` };
      }
      return { status: "sent", provider_ref: result.id, detail: `WhatsApp enviado para ${context.caregiver.name}` };
    },
  };
}
