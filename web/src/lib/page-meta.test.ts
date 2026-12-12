import { describe, expect, it } from "vitest";
import { applyPageMeta, LANDING_META, pageMeta } from "./page-meta";

describe("pageMeta", () => {
  it("gives the landing its index.html title and each screen its own", () => {
    expect(pageMeta("/")).toBe(LANDING_META);
    expect(pageMeta("/comecar").title).toBe("Comece o teste em 2 minutos · Nolie");
    expect(pageMeta("/comecar/agenda").title).toBe("Conectar o Google Agenda · Nolie");
    expect(pageMeta("/entrar/ABC123").title).toBe("Entrar · Nolie");
    expect(pageMeta("/pulseira").title).toBe("Pulseira virtual · Nolie");
    expect(pageMeta("/config/cg_1").title).toBe("Configurações · Nolie");
    expect(pageMeta("/alerta/x").title).toBe("Alerta de queda · Nolie");
    expect(pageMeta("/painel/quem-cuida").title).toBe("Quem cuida · Nolie");
    expect(pageMeta("/comecar/").title).toBe("Comece o teste em 2 minutos · Nolie");
    expect(pageMeta("/nao-existe")).toBe(LANDING_META);
  });

  it("writes the title and the meta description", () => {
    // The web tests run without a DOM: a minimal document with a title and one meta tag.
    let content = "x";
    const tag = { getAttribute: () => content, setAttribute: (_: string, v: string) => void (content = v) };
    const doc = { title: "", querySelector: () => tag } as unknown as Document;
    applyPageMeta("/pulseira", doc);
    expect(doc.title).toBe("Pulseira virtual · Nolie");
    expect(content).toBe(pageMeta("/pulseira").description);
  });
});
