/**
 * Layout of the WhatsApp messages. WhatsApp reads *bold* and _italic_ and shows a blank line as a gap, so a message is a list of
 * blocks (header, what he said, what the agent found, what was done), each one a few lines, with a blank line between blocks and every
 * link alone on its own line (the phone then shows a preview and the link is easy to tap).
 */

/** Text that comes from a person or a provider is put inside bold/italic: the characters WhatsApp reads as formatting are dropped. */
export const plain = (s: unknown): string => String(s ?? "").replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim();
export const bold = (s: unknown): string => `*${plain(s)}*`;
export const italic = (s: unknown): string => `_${plain(s)}_`;
/** What he said, between quotes (not formatted: it is his own words). */
export const quote = (s: unknown): string => `“${String(s ?? "").replace(/\s+/g, " ").trim()}”`;

/** Joins blocks with a blank line. A block is a list of lines (empty lines and empty blocks are dropped). */
export function blocks(...parts: Array<string | Array<string | false | null | undefined> | false | null | undefined>): string {
  return parts
    .map((p) => (Array.isArray(p) ? p.filter((l): l is string => !!l).join("\n") : p || ""))
    .filter((b) => b.trim().length > 0)
    .join("\n\n");
}

export const bullet = (s: string): string => `• ${s}`;
