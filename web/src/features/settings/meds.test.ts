import { describe, expect, it } from "vitest";
import { toMedBody, validateMed } from "./meds";

describe("validateMed", () => {
  it("asks for the name", () => expect(validateMed({ name: "  ", dose: "", purpose: "" })).toBe("Digite o nome do remédio."));
  it("refuses a name over 60 letters", () => expect(validateMed({ name: "a".repeat(61), dose: "", purpose: "" })).toBe("Nome muito longo."));
  it("accepts a valid form", () => expect(validateMed({ name: "Losartana", dose: "50 mg", purpose: "pressão" })).toBeNull());
});

describe("toMedBody", () => {
  it("trims and drops empty fields", () => expect(toMedBody({ name: " Losartana ", dose: "", purpose: "pressão" })).toEqual({ name: "Losartana", purpose: "pressão" }));
});
