import { normalizePhone } from "./phone.js";

export interface WhatsAppConfig {
  /** The permanent access token (or the temporary one from the test setup). */
  accessToken: string;
  /** The id of the sending phone number, from the Meta dashboard (not the number itself). */
  phoneNumberId: string;
  /** Graph API version. */
  apiVersion?: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

export type SendTemplateResult = { ok: true; id: string } | { ok: false; error: string };

export interface WhatsAppClient {
  /** Sends an approved template; `params` fill {{1}}, {{2}}... of its body, in order. */
  sendTemplate(options: {
    to: string;
    template: string;
    language: string;
    params: string[];
    /** Comes back in the status webhook, so a status can be matched to its step. */
    callbackData?: string;
  }): Promise<SendTemplateResult>;
}

export function createWhatsAppClient(config: WhatsAppConfig): WhatsAppClient {
  const doFetch = config.fetch ?? fetch;
  const version = config.apiVersion ?? "v21.0";
  return {
    async sendTemplate(options) {
      const to = normalizePhone(options.to);
      if (!to) return { ok: false, error: "telefone fora do formato internacional (+55...)" };
      const payload: Record<string, unknown> = {
        messaging_product: "whatsapp",
        to: to.slice(1), // the API wants the digits only
        type: "template",
        template: {
          name: options.template,
          language: { code: options.language },
          components: [{ type: "body", parameters: options.params.map((text) => ({ type: "text", text })) }],
        },
      };
      if (options.callbackData) payload.biz_opaque_callback_data = options.callbackData;
      try {
        const response = await doFetch(`https://graph.facebook.com/${version}/${config.phoneNumberId}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = (await response.json().catch(() => ({}))) as {
          messages?: { id: string }[];
          error?: { message?: string };
        };
        if (!response.ok || !json.messages?.[0]) {
          return { ok: false, error: json.error?.message ?? `HTTP ${response.status}` };
        }
        return { ok: true, id: json.messages[0].id };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    },
  };
}
