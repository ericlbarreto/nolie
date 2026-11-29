import { normalizePhone } from "../alerts/escalation/providers/phone.js";
import type { Notifier } from "./providers.js";

export const maskPhone = (p: string): string => (p.length > 6 ? `${p.slice(0, 3)}…${p.slice(-2)}` : "…");
const MAX_TEXT = 4000; // the Cloud API limit for a text body is 4096

/**
 * The family messages of the active listening module as real WhatsApp text through the WhatsApp Cloud API (Meta).
 * Meta only delivers free text inside the 24 h window that opens when the person writes to the business number;
 * outside it only an approved template goes through.
 *
 * Safety, on purpose and in code (not only in a setting):
 *  - it only sends to numbers in `allowTo`; any other number is refused and nothing leaves the server;
 *  - at most `maxSends` messages per process (a loop or a bug cannot spam);
 *  - an optional prefix (`[TESTE]`) so the receiver knows it is a test;
 *  - the secrets are never logged, and phone numbers are masked in every log line and error;
 *  - the text is cut to 4000 characters, never failed silently.
 */
export interface MetaNotifierOptions {
  accessToken: string;
  phoneNumberId: string;
  apiVersion?: string;
  allowTo: string[];
  /** Evaluator mode only: no allow-list here, because `ownersOnlyNotifier` (onboarding/outbound.ts) already let only each elder's verified owner through. */
  allowAny?: boolean;
  maxSends?: number;
  prefix?: string;
  fetch?: typeof fetch;
  log?: (m: string) => void;
}

export function metaWhatsAppNotifier(o: MetaNotifierOptions): Notifier & { sent: () => number } {
  const doFetch = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  const allowed = new Set(o.allowTo.map((p) => normalizePhone(p)).filter((p): p is string => !!p));
  const max = o.maxSends ?? 20;
  let count = 0;
  return {
    sent: () => count,
    async send(to, text) {
      const phone = normalizePhone(to.phone);
      if (!phone) return { ok: false, error: "phone_not_international" };
      if (!o.allowAny && !allowed.has(phone)) { log(`whatsapp: refused, ${maskPhone(phone)} is not in the allowed list`); return { ok: false, error: "recipient_not_allowed" }; }
      if (count >= max) { log(`whatsapp: refused, limit of ${max} messages reached`); return { ok: false, error: "send_limit_reached" }; }
      const body = `${o.prefix ? `${o.prefix} ` : ""}${text}`.slice(0, MAX_TEXT);
      try {
        const res = await doFetch(`https://graph.facebook.com/${o.apiVersion ?? "v21.0"}/${o.phoneNumberId}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${o.accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", to: phone.slice(1), type: "text", text: { body, preview_url: false } }),
          signal: AbortSignal.timeout(15_000),
        });
        const json = (await res.json().catch(() => ({}))) as { messages?: Array<{ id?: string }>; error?: { message?: string; code?: number; error_subcode?: number } };
        if (!res.ok) {
          const e = json.error ?? {};
          const why = `${e.code ?? res.status}${e.error_subcode ? `/${e.error_subcode}` : ""}: ${(e.message ?? "").replaceAll(phone, maskPhone(phone)).replaceAll(phone.slice(1), maskPhone(phone))}`.slice(0, 220);
          log(`whatsapp: Meta refused (${why})`);
          return { ok: false, error: why };
        }
        count++;
        log(`whatsapp: accepted by Meta for ${maskPhone(phone)}`);
        return { ok: true, id: json.messages?.[0]?.id };
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        log(`whatsapp: network error (${why.slice(0, 80)})`);
        return { ok: false, error: "network_error" };
      }
    },
  };
}
