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

/** `code` is Meta's error code (`error.code` of the Graph error), when it gave one. */
export type SendTemplateResult = { ok: true; id: string } | { ok: false; error: string; code?: number };

export interface ReplyButton {
  /** Comes back as `interactive.button_reply.id` when tapped (at most 256 characters). */
  id: string;
  /** At most 20 characters. */
  title: string;
}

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
  /**
   * Sends free text with up to three reply buttons (an interactive "button" message). Meta accepts it only inside
   * the 24 h window after the recipient last wrote; outside it the refusal is `windowClosed`.
   */
  /** Free text (only inside the 24 h window). */
  sendText?(options: { to: string; text: string }): Promise<SendTemplateResult>;
  sendButtons?(options: { to: string; body: string; buttons: ReplyButton[]; callbackData?: string }): Promise<SendTemplateResult>;
}

/** Meta's refusal of free-form content (text, interactive) outside the 24 h customer-service window. */
export const WINDOW_CLOSED_CODE = 131047;
export const windowClosed = (result: SendTemplateResult): boolean =>
  !result.ok && (result.code === WINDOW_CLOSED_CODE || /re-engagement/i.test(result.error));

export function createWhatsAppClient(config: WhatsAppConfig): WhatsAppClient {
  const doFetch = config.fetch ?? fetch;
  const version = config.apiVersion ?? "v21.0";

  async function post(rawTo: string, body: Record<string, unknown>, callbackData?: string): Promise<SendTemplateResult> {
    const to = normalizePhone(rawTo);
    if (!to) return { ok: false, error: "telefone fora do formato internacional (+55...)" };
    // The API wants the digits only.
    const payload: Record<string, unknown> = { messaging_product: "whatsapp", to: to.slice(1), ...body };
    if (callbackData) payload.biz_opaque_callback_data = callbackData;
    try {
      const response = await doFetch(`https://graph.facebook.com/${version}/${config.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await response.json().catch(() => ({}))) as {
        messages?: { id: string }[];
        error?: { message?: string; code?: number };
      };
      if (!response.ok || !json.messages?.[0]) {
        const code = typeof json.error?.code === "number" ? json.error.code : undefined;
        return { ok: false, error: json.error?.message ?? `HTTP ${response.status}`, ...(code !== undefined ? { code } : {}) };
      }
      return { ok: true, id: json.messages[0].id };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }

  return {
    sendTemplate(options) {
      return post(options.to, {
        type: "template",
        template: {
          name: options.template,
          language: { code: options.language },
          components: [{ type: "body", parameters: options.params.map((text) => ({ type: "text", text })) }],
        },
      }, options.callbackData);
    },
    sendText(options) {
      return post(options.to, { type: "text", text: { body: options.text.slice(0, 4096), preview_url: false } });
    },
    sendButtons(options) {
      return post(options.to, {
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: options.body.slice(0, 1024) },
          action: { buttons: options.buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) },
        },
      }, options.callbackData);
    },
  };
}
