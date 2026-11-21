import type { Config } from "../../../config.js";
import { createSimulatedAdapters } from "../adapters/simulated.js";
import type { AdapterRegistry } from "../types.js";
import { createTwilioCallAdapter } from "./twilio-call.js";
import { createWhatsAppClient, type WhatsAppClient } from "./whatsapp-client.js";
import { createWhatsAppMessageAdapter } from "./whatsapp-message.js";
import type { WebhookOptions } from "../../../routes/webhooks.js";

export interface Providers {
  adapters: AdapterRegistry;
  whatsapp?: WhatsAppClient;
  webhooks: WebhookOptions;
  /** What is real, for the startup log. */
  real: string[];
}

/** Simulated for every channel, and a real adapter wherever the configuration is complete. */
export function buildProviders(config: Config): Providers {
  const adapters = createSimulatedAdapters();
  const webhooks: WebhookOptions = {};
  const real: string[] = [];
  let whatsapp: WhatsAppClient | undefined;

  if (config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM && config.PUBLIC_BASE_URL) {
    adapters.phone_call = createTwilioCallAdapter({
      accountSid: config.TWILIO_ACCOUNT_SID,
      authToken: config.TWILIO_AUTH_TOKEN,
      from: config.TWILIO_FROM,
      publicBaseUrl: config.PUBLIC_BASE_URL,
    });
    webhooks.twilio = { authToken: config.TWILIO_AUTH_TOKEN, publicBaseUrl: config.PUBLIC_BASE_URL };
    real.push("phone_call (Twilio)");
  }

  if (config.WHATSAPP_ACCESS_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID) {
    whatsapp = createWhatsAppClient({
      accessToken: config.WHATSAPP_ACCESS_TOKEN,
      phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID,
      apiVersion: config.WHATSAPP_API_VERSION,
    });
    adapters.whatsapp_message = createWhatsAppMessageAdapter({ client: whatsapp, template: config.WHATSAPP_TEMPLATE_FALL });
    if (config.WHATSAPP_APP_SECRET && config.WHATSAPP_VERIFY_TOKEN) {
      webhooks.whatsapp = { appSecret: config.WHATSAPP_APP_SECRET, verifyToken: config.WHATSAPP_VERIFY_TOKEN };
    }
    real.push("whatsapp_message (WhatsApp Cloud API)");
  }

  return { adapters, whatsapp, webhooks, real };
}
