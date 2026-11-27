import { describe, expect, it } from "vitest";
import type { Block } from "../../../src/agent/blocks.js";
import { renderForWhatsApp } from "../../../src/agent/channels/whatsapp/render.js";

const chart: Block = { type: "chart", kind: "bars", title: "Dor por dia", unit: "vezes", points: [{ label: "21/11", value: 1 }, { label: "22/11", value: 2 }, { label: "23/11", value: 0 }] };

describe("renderForWhatsApp", () => {
  it("joins the paragraphs with a blank line", () => {
    expect(renderForWhatsApp({ paragraphs: ["a", "b"], blocks: [] })).toBe("a\n\nb");
  });
  it("turns a chart into a short series and a link to the web page", () => {
    const text = renderForWhatsApp({ paragraphs: ["Veja."], blocks: [chart] }, "https://nolie.example");
    expect(text).toBe("Veja.\n\nDor por dia (vezes por dia): 21/11 1, 22/11 2, 23/11 0\nVer o gráfico: https://nolie.example/agente");
  });
  it("leaves the link out when there is no web url", () => {
    expect(renderForWhatsApp({ paragraphs: ["x"], blocks: [chart] })).not.toContain("http");
  });
});
