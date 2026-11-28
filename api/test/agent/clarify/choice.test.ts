import { describe, expect, it } from "vitest";
import { askText, parseChoice } from "../../../src/agent/clarify/choice.js";

const options = [{ id: "m1", name: "Losartana", dose: "50 mg" }, { id: "m2", name: "Metformina", dose: null }];

describe("parseChoice", () => {
  it("takes a number, with or without punctuation", () => {
    expect(parseChoice("1", options, false)).toEqual({ kind: "option", option: options[0] });
    expect(parseChoice(" 2) ", options, false)).toEqual({ kind: "option", option: options[1] });
  });
  it("takes the number after the options as 'other'", () => {
    expect(parseChoice("3", options, false)).toEqual({ kind: "other" });
  });
  it("takes a registered name written in words", () => {
    expect(parseChoice("é a losartana", options, false)).toEqual({ kind: "option", option: options[0] });
    expect(parseChoice("metformina", options, false)).toEqual({ kind: "option", option: options[1] });
  });
  it("takes a short typed name only when it was asked for", () => {
    expect(parseChoice("Sinvastatina", options, true)).toEqual({ kind: "typed", name: "Sinvastatina" });
    expect(parseChoice("Sinvastatina", options, false)).toEqual({ kind: "none" });
  });
  it("does not take a question or a long text as an answer", () => {
    expect(parseChoice("Como foi a semana?", options, false)).toEqual({ kind: "none" });
    expect(parseChoice("Como foi a semana?", options, true)).toEqual({ kind: "none" });
    expect(parseChoice("x".repeat(80), options, true)).toEqual({ kind: "none" });
  });
});

describe("askText", () => {
  it("lists the options and an 'other' choice", () => {
    expect(askText("Faltou o remédio", options)).toBe("Preciso conferir uma coisa: ele disse “Faltou o remédio”. Qual remédio é? 1) Losartana 50 mg 2) Metformina 3) Outro. Responda com o número.");
  });
  it("asks for the name when there is no registered medicine", () => {
    expect(askText("Faltou o remédio", [])).toBe("Preciso conferir uma coisa: ele disse “Faltou o remédio”. Qual remédio é? Responda com o nome.");
  });
});

describe("parseChoice by purpose", () => {
  const withPurpose = [{ id: "m1", name: "Losartana", dose: "50 mg", purpose: "pressão" }, { id: "m2", name: "Metformina", dose: null, purpose: "diabetes" }];
  it("picks the one option registered for the purpose that was said", () => {
    expect(parseChoice("é o da pressão", withPurpose, false)).toEqual({ kind: "option", option: withPurpose[0] });
    expect(parseChoice("o remédio do açúcar", withPurpose, false)).toEqual({ kind: "option", option: withPurpose[1] });
  });
  it("never when two options share the purpose, or the purpose word is not said as a medicine", () => {
    const two = [...withPurpose, { id: "m3", name: "Anlodipino", dose: "5 mg", purpose: "pressão" }];
    expect(parseChoice("é o da pressão", two, false)).toEqual({ kind: "none" });
    expect(parseChoice("pressão", withPurpose, false)).toEqual({ kind: "none" });
  });
  it("an answer with a negation picks nothing", () => {
    expect(parseChoice("não é o da pressão", withPurpose, false)).toEqual({ kind: "none" });
    expect(parseChoice("não é Losartana", withPurpose, false)).toEqual({ kind: "none" });
  });
});
