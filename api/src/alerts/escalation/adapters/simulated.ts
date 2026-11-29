import type { Channel, EscalationStep } from "../../../db/types.js";
import type { AdapterRegistry, ChannelAdapter, IncidentContext, SendResult } from "../types.js";

const WHAT: Partial<Record<Channel, (name: string) => string>> = {
  whatsapp_message: (name) => `WhatsApp para ${name}`,
  phone_call: (name) => `Ligando para ${name}`,
};

/**
 * Sends nothing. It only reports success, so the timeline and the timers can be shown
 * and rehearsed without any account (stage 1 of the channels).
 */
export function createSimulatedAdapter(
  channel: Channel,
  options: { fail?: (step: EscalationStep) => boolean; onSend?: (step: EscalationStep, context: IncidentContext) => void } = {},
): ChannelAdapter {
  return {
    channel,
    async send(step, context): Promise<SendResult> {
      options.onSend?.(step, context);
      if (options.fail?.(step)) {
        return { status: "failed", detail: `Simulado: falha ao contatar ${context.caregiver.name}` };
      }
      return {
        status: "sent",
        provider_ref: `sim-${channel}-${context.incident.id}-${step.order}`,
        detail: `${WHAT[channel]?.(context.caregiver.name) ?? `Contato com ${context.caregiver.name}`} (simulado)`,
      };
    },
  };
}

export function createSimulatedAdapters(options: Parameters<typeof createSimulatedAdapter>[1] = {}): AdapterRegistry {
  return {
    whatsapp_message: createSimulatedAdapter("whatsapp_message", options),
    phone_call: createSimulatedAdapter("phone_call", options),
  };
}

/**
 * The phone call step when real calls are switched off (TWILIO_CALLS=off): it reports the call as made, worded like
 * the real one ("Ligando para Pedro"), so the escalation and every screen behave as usual without using Twilio.
 */
export function createSilentCallAdapter(): ChannelAdapter {
  return {
    channel: "phone_call",
    async send(step, context): Promise<SendResult> {
      return { status: "sent", provider_ref: `silent-call-${context.incident.id}-${step.order}`, detail: `Ligando para ${context.caregiver.name}` };
    },
  };
}
