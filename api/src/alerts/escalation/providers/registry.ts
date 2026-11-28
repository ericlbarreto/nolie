import type { Config } from "../../../config.js";
import { createSilentCallAdapter, createSimulatedAdapters } from "../adapters/simulated.js";
import type { AdapterRegistry } from "../types.js";
import { createTwilioCallAdapter } from "./twilio-call.js";
import { createTwilioWhatsAppAdapter } from "./twilio-whatsapp.js";
import { createWhatsAppClient, type WhatsAppClient } from "./whatsapp-client.js";
import { createWhatsAppMessageAdapter } from "./whatsapp-message.js";
import type { WebhookOptions } from "../../../routes/webhooks.js";

export interface Providers {
  adapters: AdapterRegistry;
  whatsapp?: WhatsAppClient;
  webhooks: WebhookOptions;
  /** What is real, for the startup log. */
  real: string[];
  /** Channels whose real provider is configured but switched off on purpose, for the startup log. */
  muted: string[];
}

export interface ProviderDeps {
  /** When a phone (by `phoneKey`) last wrote to our WhatsApp number: the fall alert's reply buttons need the 24 h window. */
  lastWhatsAppInbound?: (phoneKey: string) => Promise<Date | undefined>;
}

/** Simulated for every channel, and a real adapter wherever the configuration is complete. */
export function buildProviders(config: Config, deps: ProviderDeps = {}): Providers {
  const adapters = createSimulatedAdapters();
  const webhooks: WebhookOptions = {};
  const real: string[] = [];
  const muted: string[] = [];
  let whatsapp: WhatsAppClient | undefined;

  const twilioCallReady = config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM && config.PUBLIC_BASE_URL;
  if (twilioCallReady && config.TWILIO_CALLS === "off") {
    // The step still runs and reads like a real call on every screen; nothing is dialed.
    adapters.phone_call = createSilentCallAdapter();
    muted.push("phone_call (TWILIO_CALLS=off)");
  } else if (config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM && config.PUBLIC_BASE_URL) {
    adapters.phone_call = createTwilioCallAdapter({
      accountSid: config.TWILIO_ACCOUNT_SID,
      authToken: config.TWILIO_AUTH_TOKEN,
      from: config.TWILIO_FROM,
      publicBaseUrl: config.PUBLIC_BASE_URL,
    });
    webhooks.twilio = {
      authToken: config.TWILIO_AUTH_TOKEN,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      allowUnsigned: config.TWILIO_ALLOW_UNSIGNED === "1",
    };
    real.push("phone_call (Twilio)");
  }

  // WhatsApp through Twilio, unless the Meta Cloud API is set up too (it wins, below).
  const twilioReady = config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.PUBLIC_BASE_URL;
  const metaReady = config.WHATSAPP_ACCESS_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID;
  if (twilioReady && config.TWILIO_WHATSAPP_FROM && !metaReady) {
    adapters.whatsapp_message = createTwilioWhatsAppAdapter({
      accountSid: config.TWILIO_ACCOUNT_SID!,
      authToken: config.TWILIO_AUTH_TOKEN!,
      from: config.TWILIO_WHATSAPP_FROM,
      publicBaseUrl: config.PUBLIC_BASE_URL!,
    });
    webhooks.twilio = {
      authToken: config.TWILIO_AUTH_TOKEN!,
      publicBaseUrl: config.PUBLIC_BASE_URL!,
      allowUnsigned: config.TWILIO_ALLOW_UNSIGNED === "1",
    };
    real.push("whatsapp_message (Twilio WhatsApp)");
  }

  if (config.WHATSAPP_ACCESS_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID) {
    whatsapp = createWhatsAppClient({
      accessToken: config.WHATSAPP_ACCESS_TOKEN,
      phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID,
      apiVersion: config.WHATSAPP_API_VERSION,
    });
    const webhookReady = !!(config.WHATSAPP_APP_SECRET && config.WHATSAPP_VERIFY_TOKEN);
    // Reply buttons only when the webhook that answers them is wired (the app wires the fall-reply handler with it).
    adapters.whatsapp_message = createWhatsAppMessageAdapter({
      client: whatsapp,
      template: config.WHATSAPP_TEMPLATE_FALL,
      webPublicUrl: config.WEB_PUBLIC_URL,
      ...(webhookReady && deps.lastWhatsAppInbound ? { lastInboundAt: deps.lastWhatsAppInbound } : {}),
      log: (message) => console.warn(message),
    });
    if (webhookReady) {
      webhooks.whatsapp = { appSecret: config.WHATSAPP_APP_SECRET!, verifyToken: config.WHATSAPP_VERIFY_TOKEN!, phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID };
    }
    real.push("whatsapp_message (WhatsApp Cloud API)");
  }

  return { adapters, whatsapp, webhooks, real, muted };
}
