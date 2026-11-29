import { maskPhone, phoneKey } from "./phone.js";

export type SendResult = { ok: true; id: string } | { ok: false; error: string };
export type MediaResult = { ok: true; data: Buffer; mime: string } | { ok: false; error: string };

export interface WhatsAppGateway {
  sendText(to: string, text: string): Promise<SendResult>;
  sendTemplate(to: string, template: string, language: string, params: string[]): Promise<SendResult>;
  downloadMedia(mediaId: string): Promise<MediaResult>;
  /** How many messages this process has handed to Meta. */
  sent(): number;
}

export interface MetaGatewayOptions {
  accessToken: string;
  phoneNumberId: string;
  apiVersion?: string;
  /** E.164 numbers that may receive anything. Mandatory while the Meta test number is used. */
  allowTo: string[];
  /**
   * Evaluator mode only: no allow-list here, because every recipient was already checked by the evaluator gate
   * (`ownersOnlyGateway` in onboarding/outbound.ts: verified owners of active demo persons, within their daily budget)
   * or is the sender of the very message being answered.
   */
  allowAny?: boolean;
  maxSends?: number;
  prefix?: string;
  maxMediaBytes?: number;
  fetch?: typeof fetch;
  log?: (message: string) => void;
}

const MAX_TEXT = 1500;

/**
 * WhatsApp Cloud API (Meta). Safe by construction: only allow-listed recipients, a cap per process, masked phones in
 * every log line and error, text cut to 1500 characters. Never throws: failures come back as `{ ok: false }`.
 */
export function metaGateway(o: MetaGatewayOptions): WhatsAppGateway {
  const doFetch = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  const version = o.apiVersion ?? "v21.0";
  // Blank entries would otherwise match a blank recipient.
  const allowed = new Set(o.allowTo.map(phoneKey).filter((k) => k.length > 0));
  const max = o.maxSends ?? 50;
  const maxMedia = o.maxMediaBytes ?? 16 * 1024 * 1024;
  let count = 0;

  /** Hide the recipient (any spelling) and any other long digit run, then cap the length. */
  const scrub = (text: string, to: string): string => {
    let out = text;
    for (const d of new Set([to.replace(/\D/g, ""), phoneKey(to)])) if (d) out = out.replaceAll(d, maskPhone(to));
    return out.replace(/\+?\d[\d\s().-]{6,}\d/g, "…").slice(0, 220);
  };

  async function post(to: string, body: Record<string, unknown>): Promise<SendResult> {
    const key = phoneKey(to);
    if (key.length === 0 || (!o.allowAny && !allowed.has(key))) {
      log(`whatsapp: refused, ${maskPhone(to)} is not in the allowed list`);
      return { ok: false, error: "recipient_not_allowed" };
    }
    if (count >= max) {
      log(`whatsapp: refused, limit of ${max} messages reached`);
      return { ok: false, error: "send_limit_reached" };
    }
    // Reserve the slot before awaiting, so concurrent sends cannot pass the cap together.
    count++;
    try {
      const res = await doFetch(`https://graph.facebook.com/${version}/${o.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${o.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to: to.replace(/\D/g, ""), ...body }),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { code?: number; error_subcode?: number; message?: string } };
      if (!res.ok || !json.messages?.[0]?.id) {
        // Meta answered with a refusal: nothing was handed over, give the slot back.
        count--;
        const e = json.error ?? {};
        const why = scrub(`${e.code ?? res.status}${e.error_subcode ? `/${e.error_subcode}` : ""}: ${e.message ?? ""}`, to);
        log(`whatsapp: Meta refused (${why})`);
        return { ok: false, error: why };
      }
      log(`whatsapp: accepted by Meta for ${maskPhone(to)}`);
      return { ok: true, id: json.messages[0].id };
    } catch (error) {
      // No answer: the message may still have gone out, so the slot stays used. Log the error kind only.
      log(`whatsapp: network error (${error instanceof Error ? error.name : "unknown"})`);
      return { ok: false, error: "network_error" };
    }
  }

  return {
    sent: () => count,
    sendText: (to, text) => post(to, { type: "text", text: { body: `${o.prefix ? `${o.prefix} ` : ""}${text}`.slice(0, MAX_TEXT), preview_url: false } }),
    sendTemplate: (to, template, language, params) =>
      post(to, { type: "template", template: { name: template, language: { code: language }, components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] } }),
    async downloadMedia(mediaId) {
      try {
        const meta = await doFetch(`https://graph.facebook.com/${version}/${encodeURIComponent(mediaId)}`, { headers: { Authorization: `Bearer ${o.accessToken}` }, signal: AbortSignal.timeout(15_000) });
        const info = (await meta.json().catch(() => ({}))) as { url?: string; mime_type?: string };
        // The token is only ever sent over https.
        if (!meta.ok || !info.url || !info.url.startsWith("https://")) return { ok: false, error: "media_unavailable" };
        const file = await doFetch(info.url, { headers: { Authorization: `Bearer ${o.accessToken}` }, signal: AbortSignal.timeout(30_000) });
        if (!file.ok) return { ok: false, error: "media_unavailable" };
        const declared = Number(file.headers.get("content-length"));
        if (Number.isFinite(declared) && declared > maxMedia) return { ok: false, error: "media_too_large" };
        const data = Buffer.from(await file.arrayBuffer());
        if (data.length > maxMedia) return { ok: false, error: "media_too_large" };
        return { ok: true, data, mime: info.mime_type ?? "application/octet-stream" };
      } catch {
        return { ok: false, error: "network_error" };
      }
    },
  };
}
