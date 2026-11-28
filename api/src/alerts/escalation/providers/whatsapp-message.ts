import { maskPhone, phoneKey } from "../../../agent/channels/whatsapp/phone.js";
import { fallButtons } from "../fall-replies.js";
import type { ChannelAdapter, IncidentContext, SendResult } from "../types.js";
import type { EscalationStep } from "../../../db/types.js";
import { windowClosed, type SendTemplateResult, type WhatsAppClient } from "./whatsapp-client.js";

export interface WhatsAppMessageOptions {
  client: WhatsAppClient;
  /** Name of the approved template for a fall. Its body takes {{1}} person, {{2}} place, {{3}} time. */
  template: string;
  language?: string;
  /** Public address of the web app (https, no trailing slash). With it the message links to `/alerta/<id>`. */
  webPublicUrl?: string;
  /**
   * When the caregiver last wrote to our number (by `phoneKey`). Reply buttons go only when this says they wrote
   * within the window, and only when it is given: pass it only where the button answers are handled.
   */
  lastInboundAt?: (phoneKey: string) => Promise<Date | undefined>;
  now?: () => Date;
  log?: (message: string) => void;
}

/** Meta's window is 24 h; keep a margin so a message never lands just after it closed. */
export const BUTTON_WINDOW_MS = 23.5 * 3_600_000;
const BODY_MAX = 1024;

const clock = (date: Date) =>
  new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(date);

/**
 * Sends the fall alert by WhatsApp. When the caregiver wrote to our number in the last 23 h 30, as an interactive
 * message with three reply buttons ("Estou indo", "Alarme falso", "Já foi resolvido") and the alert link; otherwise,
 * or when Meta refuses the buttons for the closed window, as the approved template. Any other refusal fails the step.
 * Meta may also accept the buttons and refuse them later (status webhook, 131047): `resendOutsideWindow` is that
 * safety net.
 */
export function createWhatsAppMessageAdapter(options: WhatsAppMessageOptions): ChannelAdapter {
  const now = options.now ?? (() => new Date());
  const place = (context: IncidentContext) => (context.locationLink ? `${context.locationText} ${context.locationLink}` : context.locationText);
  const callbackData = (step: EscalationStep, context: IncidentContext) => `${context.incident.id}:${step.order}`;

  const template = (step: EscalationStep, context: IncidentContext) =>
    options.client.sendTemplate({
      to: context.caregiver.phone,
      template: options.template,
      language: options.language ?? "pt_BR",
      params: [context.person.display_name, place(context), clock(context.at)],
      callbackData: callbackData(step, context),
    });

  /** The alert text and the link; a long place is trimmed so the link is never cut. */
  function body(context: IncidentContext): string {
    const link = options.webPublicUrl ? `\n\nVer o alerta: ${options.webPublicUrl}/alerta/${context.incident.id}` : "";
    const line = (where: string) => `Atenção: ${context.person.display_name} pode ter caído (${where}) às ${clock(context.at)}. Verifique se está tudo bem.`;
    let where = place(context);
    const room = BODY_MAX - (line("") + link).length;
    if (where.length > room) where = room > 1 ? `${where.slice(0, room - 1)}…` : "";
    return (line(where) + link).slice(0, BODY_MAX);
  }

  async function windowOpen(phone: string): Promise<boolean> {
    if (!options.lastInboundAt || !options.client.sendButtons) return false;
    try {
      const last = await options.lastInboundAt(phoneKey(phone));
      return !!last && now().getTime() - last.getTime() < BUTTON_WINDOW_MS;
    } catch (error) {
      // Never lose the alert over the lookup: treat the window as closed and send the template.
      options.log?.(`whatsapp: last inbound lookup failed (${maskPhone(phone)}): ${error instanceof Error ? error.name : "error"}`);
      return false;
    }
  }

  const toResult = (result: SendTemplateResult, context: IncidentContext): SendResult =>
    result.ok
      ? { status: "sent", provider_ref: result.id, detail: `WhatsApp enviado para ${context.caregiver.name}` }
      : { status: "failed", detail: `WhatsApp recusou a mensagem para ${context.caregiver.name}: ${result.error}` };

  return {
    channel: "whatsapp_message",
    async send(step, context): Promise<SendResult> {
      let result: SendTemplateResult | undefined;
      if (await windowOpen(context.caregiver.phone)) {
        result = await options.client.sendButtons!({
          to: context.caregiver.phone,
          body: body(context),
          buttons: fallButtons(context.incident.id),
          callbackData: callbackData(step, context),
        });
      }
      if (!result || windowClosed(result)) result = await template(step, context);
      return toResult(result, context);
    },
    async resendOutsideWindow(step, context) {
      return toResult(await template(step, context), context);
    },
  };
}
