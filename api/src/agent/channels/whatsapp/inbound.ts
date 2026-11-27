export interface InboundMessage {
  id: string;
  /** The WhatsApp id of the sender: digits only. */
  from: string;
  at: string;
  kind: "text" | "audio" | "button" | "unsupported";
  text?: string;
  mediaId?: string;
  mime?: string;
  replyId?: string;
  /** The WhatsApp number the message was sent to (`value.metadata.phone_number_id`), when Meta says it. */
  phoneNumberId?: string;
}

type Raw = Record<string, any>;
const obj = (x: unknown): Raw | undefined => (x && typeof x === "object" && !Array.isArray(x) ? (x as Raw) : undefined);
const str = (x: unknown): string | undefined => (typeof x === "string" && x ? x : undefined);

/** The messages inside a Meta webhook payload (`entry[].changes[].value.messages[]`). Never throws. */
export function parseInbound(payload: unknown): InboundMessage[] {
  const out: InboundMessage[] = [];
  const entries = obj(payload)?.entry;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    const changes = obj(entry)?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = obj(obj(change)?.value);
      const messages = value?.messages;
      const phoneNumberId = str(obj(value?.metadata)?.phone_number_id);
      if (!Array.isArray(messages)) continue;
      for (const raw of messages) {
        const m = obj(raw);
        const id = str(m?.id);
        const from = (str(m?.from) ?? "").replace(/\D/g, "");
        if (!m || !id || !from) continue;
        const seconds = typeof m.timestamp === "string" || typeof m.timestamp === "number" ? Number(m.timestamp) : NaN;
        const date = new Date(seconds > 0 ? seconds * 1000 : Date.now());
        // An out-of-range timestamp gives an Invalid Date, whose toISOString() throws: fall back to now.
        const at = (Number.isNaN(date.getTime()) ? new Date() : date).toISOString();
        const base = { id, from, at, ...(phoneNumberId ? { phoneNumberId } : {}) };
        if (m.type === "text" && str(obj(m.text)?.body)) out.push({ ...base, kind: "text", text: str(obj(m.text)?.body) });
        else if (m.type === "audio" && str(obj(m.audio)?.id)) out.push({ ...base, kind: "audio", mediaId: str(obj(m.audio)?.id), mime: str(obj(m.audio)?.mime_type) });
        else if (m.type === "button") out.push({ ...base, kind: "button", replyId: str(obj(m.button)?.payload), text: str(obj(m.button)?.text) });
        else if (m.type === "interactive" && obj(m.interactive)?.type === "button_reply") {
          const r = obj(obj(m.interactive)?.button_reply);
          out.push({ ...base, kind: "button", replyId: str(r?.id), text: str(r?.title) });
        } else out.push({ ...base, kind: "unsupported" });
      }
    }
  }
  return out;
}
