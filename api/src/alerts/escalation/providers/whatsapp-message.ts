import { fallButtons } from "../fall-replies.js";
import type { ChannelAdapter, SendResult } from "../types.js";
import { windowClosed, type WhatsAppClient } from "./whatsapp-client.js";

export interface WhatsAppMessageOptions {
  client: WhatsAppClient;
  /** Name of the approved template for a fall. Its body takes {{1}} person, {{2}} place, {{3}} time. */
  template: string;
  language?: string;
  /** Public address of the web app (https, no trailing slash). With it the message links to `/alerta/<id>`. */
  webPublicUrl?: string;
}

const clock = (date: Date) =>
  new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(date);

/**
 * Sends the fall alert by WhatsApp. First as an interactive message with three reply buttons ("Estou indo",
 * "Alarme falso", "Já foi resolvido") and the alert link; Meta accepts it only inside the 24 h window, so when it
 * refuses for that reason the approved template goes instead (no buttons). Any other refusal fails the step.
 */
export function createWhatsAppMessageAdapter(options: WhatsAppMessageOptions): ChannelAdapter {
  return {
    channel: "whatsapp_message",
    async send(step, context): Promise<SendResult> {
      const place = context.locationLink ? `${context.locationText} ${context.locationLink}` : context.locationText;
      const at = clock(context.at);
      const callbackData = `${context.incident.id}:${step.order}`;
      const to = context.caregiver.phone;

      let result = options.client.sendButtons
        ? await options.client.sendButtons({
            to,
            body: [
              `Atenção: ${context.person.display_name} pode ter caído (${place}) às ${at}. Verifique se está tudo bem.`,
              ...(options.webPublicUrl ? [`Ver o alerta: ${options.webPublicUrl}/alerta/${context.incident.id}`] : []),
            ].join("\n\n"),
            buttons: fallButtons(context.incident.id),
            callbackData,
          })
        : undefined;
      if (!result || windowClosed(result)) {
        result = await options.client.sendTemplate({
          to,
          template: options.template,
          language: options.language ?? "pt_BR",
          params: [context.person.display_name, place, at],
          callbackData,
        });
      }
      if (!result.ok) {
        return { status: "failed", detail: `WhatsApp recusou a mensagem para ${context.caregiver.name}: ${result.error}` };
      }
      return { status: "sent", provider_ref: result.id, detail: `WhatsApp enviado para ${context.caregiver.name}` };
    },
  };
}
