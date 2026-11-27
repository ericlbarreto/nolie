import { describe, expect, it } from "vitest";
import { compose, oneLine } from "../../../src/agent/proactive/compose.js";

describe("compose", () => {
  it("states a recurring report with dates and quotes", () => {
    expect(compose({ kind: "recurring", key: "k", label: "dor (barriga)", count: 3, items: [{ day: "21/11", quote: "Dor na barriga" }, { day: "22/11", quote: "A dor voltou" }] }, "Seu José")).toBe(
      "Seu José falou de dor (barriga) 3 vezes nos últimos 7 dias: 21/11 “Dor na barriga”; 22/11 “A dor voltou”. Quer que eu mostre um gráfico?",
    );
  });
  it("states a medicine whose task is still open, with or without an owner", () => {
    expect(compose({ kind: "medicine_pending", key: "t", quote: "O remédio tá acabando", hours: 51, owner: null }, "Seu José")).toBe("O recado “O remédio tá acabando” foi registrado há 51 h e a tarefa ainda está aberta (sem responsável).");
    expect(compose({ kind: "medicine_pending", key: "t", quote: "Acabou", hours: 30, owner: "Maria" }, "Seu José")).toContain("(com Maria)");
  });
  it("introduces the weekly summary", () => {
    expect(compose({ kind: "weekly", key: "k", text: "3 relatos de dor." }, "Seu José")).toBe("Resumo da semana de Seu José: 3 relatos de dor.");
  });
});

describe("oneLine", () => {
  it("flattens line breaks and cuts to the limit", () => {
    expect(oneLine("a\n\n b\t c")).toBe("a b c");
    expect(oneLine("x".repeat(700))).toHaveLength(600);
  });
});
