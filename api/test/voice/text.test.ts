import { describe, expect, it } from "vitest";
import { autoAlias, medMatches, norm, purposeMatches, purposeTerms } from "../../src/voice/text.js";

const losartana = { alias: "o da pressão", purpose: "pressão" };
const metformina = { alias: "o da diabetes", purpose: "diabetes" };
const sinvastatina = { alias: "o de colesterol", purpose: "colesterol" };

describe("autoAlias", () => {
  it("takes the first term of the purpose, without the comma", () => {
    expect(autoAlias("pressão, coração", "Losartana")).toBe("o de pressão");
    expect(autoAlias("pressão,coração", "Losartana")).toBe("o de pressão");
    expect(autoAlias(" , ", "Losartana")).toBe("Losartana");
    expect(autoAlias(null, "Losartana")).toBe("Losartana");
  });
});

describe("purposeTerms", () => {
  it("splits on commas and adds the synonyms", () => {
    expect(purposeTerms("Pressão")).toEqual(["pressao", "pressao alta", "hipertensao"]);
    expect(purposeTerms("diabetes, colesterol")).toEqual(["diabetes", "diabete", "acucar", "glicose", "colesterol"]);
    expect(purposeTerms(null)).toEqual([]);
    expect(purposeTerms("  ")).toEqual([]);
  });
});

describe("medMatches: a purpose word only counts right after a medicine word or 'o da/do'", () => {
  it("finds the medicine by its purpose", () => {
    expect(medMatches(losartana, norm("acabou o remédio de pressão alta"))).toBe(true);
    expect(medMatches(losartana, norm("acabou o da hipertensão"))).toBe(true);
    expect(medMatches(metformina, norm("acabou o remédio do açúcar"))).toBe(true);
  });
  it("never from a purpose word alone", () => {
    expect(medMatches(losartana, norm("minha pressão acabou de subir"))).toBe(false);
    expect(medMatches(metformina, norm("acabou o açúcar"))).toBe(false);
    expect(medMatches(sinvastatina, norm("acabou o da pressão"))).toBe(false);
    expect(purposeMatches({ purpose: "dor" }, norm("acabou o remédio. a dor voltou"))).toBe(false);
  });
  it("a medicine registered by its name is still found by the name", () => {
    expect(medMatches({ alias: "Paracetamol", purpose: null }, norm("acabou o paracetamol"))).toBe(true);
  });
});
