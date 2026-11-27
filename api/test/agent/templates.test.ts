import { describe, expect, it } from "vitest";
import { main as nudgeMain, preview } from "../../tools/agent-nudge-check.js";
import { buildClarifyPayload, buildTemplatePayload, main as templatesMain } from "../../tools/agent-templates.js";

describe("buildTemplatePayload", () => {
  const p = buildTemplatePayload();
  const body = p.components[0]!;
  it("has the name, language and category the engine and Meta expect", () => {
    expect(p.name).toBe("agente_novidade");
    expect(p.language).toBe("pt_BR");
    expect(p.category).toBe("UTILITY");
  });
  it("keeps the variable away from the start and the end of the body", () => {
    expect(body.text).toBe("Nolie informa: {{1}} Se quiser, responda esta mensagem para conversar com o agente.");
    expect(body.text.indexOf("{{1}}")).toBeGreaterThan(0);
    expect(body.text.trimEnd().endsWith("{{1}}")).toBe(false);
    expect(body.text.match(/\{\{\d+\}\}/g)).toEqual(["{{1}}"]);
  });
  it("gives one example value per variable", () => {
    expect(body.example.body_text).toEqual([["Seu José falou de dor 3 vezes nesta semana."]]);
  });
});

describe("buildClarifyPayload", () => {
  const p = buildClarifyPayload();
  const body = p.components[0]!;
  it("is the question template Meta expects", () => {
    expect(p.name).toBe("agente_pergunta");
    expect(p.language).toBe("pt_BR");
    expect(p.category).toBe("UTILITY");
    expect(body.text).toBe("Nolie precisa conferir uma coisa: {{1}} Responda esta mensagem.");
    expect(body.text.match(/\{\{\d+\}\}/g)).toEqual(["{{1}}"]);
    expect(body.example.body_text).toHaveLength(1);
    expect(body.example.body_text[0]).toHaveLength(1);
  });
});

describe("the tools", () => {
  it("run as a dry run with no environment and exit 0; --create or --send without credentials exits 2", async () => {
    expect(await templatesMain([], {})).toBe(0);
    expect(await templatesMain(["--create"], {})).toBe(2);
    expect(await nudgeMain(["--now", "2026-11-23T15:00:00Z"], {})).toBe(0);
    expect(await nudgeMain(["--send"], {})).toBe(2);
    expect(await nudgeMain(["--now", "nope"], {})).toBe(1);
  });
  it("previews the synthetic week: a recurring report and a pending medicine, and the quiet hours", async () => {
    const day = await preview(new Date("2026-11-23T15:00:00Z"));
    expect(day.texts).toHaveLength(2);
    expect(day.texts[0]).toContain("dor (barriga) 3 vezes");
    expect(day.texts[1]).toContain("tarefa ainda está aberta");
    expect(day.decision).toEqual({ send: true });
    expect((await preview(new Date("2026-11-24T04:00:00Z"))).decision).toMatchObject({ send: false, reason: "quiet_hours" });
  });
});
