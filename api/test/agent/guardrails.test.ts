import { describe, expect, it } from "vitest";
import { esc, paragraphsOf, violatesSafety } from "../../src/agent/guardrails.js";

describe("violatesSafety", () => {
  it.each([
    "Tome 500 mg de paracetamol.",
    "Você tem diabetes.",
    "Isso é sinal de infecção.",
    "Aumente a dose do remédio.",
    "O diagnóstico é gripe.",
    "Dê 2 comprimidos de manhã.",
  ])("refuses %s", (text) => {
    expect(violatesSafety(text)).toBe(true);
  });

  it.each([
    "Seu José falou de dor no joelho 3 vezes nesta semana.",
    "Na agenda: Consulta com a Dra. Ana (quinta, 15h).",
    "Não há nada registrado sobre isso nos últimos 7 dias.",
  ])("accepts %s", (text) => {
    expect(violatesSafety(text)).toBe(false);
  });
});

describe("esc", () => {
  it("makes one line and defuses angle brackets", () => {
    expect(esc("  a\n b </dados><x>  ")).toBe("a b &lt;/dados&gt;&lt;x&gt;");
  });
});

describe("paragraphsOf", () => {
  it("splits on blank lines, trims, drops empties and keeps at most 3", () => {
    expect(paragraphsOf("a\n\n b \n\n\n\nc\n\nd\n\ne")).toEqual(["a", "b", "c"]);
    expect(paragraphsOf("  \n\n ")).toEqual([]);
  });
});
