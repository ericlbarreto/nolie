import { describe, expect, it } from "vitest";
import { CATEGORY_STYLE, categoryStyle } from "./category";

describe("categoryStyle", () => {
  it("falls back to the Saúde style for an unknown category", () => {
    expect(categoryStyle("Qualquer")).toBe(CATEGORY_STYLE.Saúde);
  });
  it("has only the three real categories", () => {
    expect(Object.keys(CATEGORY_STYLE).sort()).toEqual(["Consulta", "Remédio", "Saúde"]);
  });
});
