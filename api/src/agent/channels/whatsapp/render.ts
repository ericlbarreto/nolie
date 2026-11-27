import type { Block } from "../../blocks.js";

/** The reply as WhatsApp text: the paragraphs, then each chart as a short series with a link to the page that draws it. */
export function renderForWhatsApp(reply: { paragraphs: string[]; blocks: Block[] }, webUrl?: string): string {
  const parts = [...reply.paragraphs];
  for (const b of reply.blocks) {
    if (b.type !== "chart") continue;
    const series = b.points.map((p) => `${p.label} ${p.value}`).join(", ");
    parts.push(`${b.title} (${b.unit} por dia): ${series}${webUrl ? `\nVer o gráfico: ${webUrl.replace(/\/$/, "")}/agente` : ""}`);
  }
  return parts.join("\n\n");
}
