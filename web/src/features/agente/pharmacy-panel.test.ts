import { describe, expect, it } from "vitest";
import { emptySearchNote, hasHomeAddress, pharmacyPanel, searchFailure } from "./pharmacy-panel";

const base = { isMedicine: true, live: true, pharmacyCount: 0, hasAddress: true };
describe("pharmacyPanel", () => {
  it("lists when there are pharmacies", () => expect(pharmacyPanel({ ...base, pharmacyCount: 2, hasAddress: false })).toBe("list"));
  it("asks for the address when there is none", () => expect(pharmacyPanel({ ...base, hasAddress: false })).toBe("no-address"));
  it("offers the search when the address exists", () => expect(pharmacyPanel(base)).toBe("search"));
  it("shows nothing while the address loads, in the demo, or for other tasks", () => {
    expect(pharmacyPanel({ ...base, hasAddress: undefined })).toBe("none");
    expect(pharmacyPanel({ ...base, live: false })).toBe("none");
    expect(pharmacyPanel({ ...base, isMedicine: false })).toBe("none");
  });
});
describe("hasHomeAddress", () => {
  it("needs street and city", () => {
    expect(hasHomeAddress(undefined)).toBeUndefined();
    expect(hasHomeAddress({ address: "", city: "" })).toBe(false);
    expect(hasHomeAddress({ address: "Rua A, 1", city: " " })).toBe(false);
    expect(hasHomeAddress({ address: "Rua A, 1", city: "Recife" })).toBe(true);
  });
});
describe("searchFailure", () => {
  it("says something short for each failure", () => {
    expect(searchFailure(409, "no_address")).toMatch(/endereço/);
    expect(searchFailure(502, undefined)).toMatch(/instantes/);
    expect(searchFailure(0, undefined)).toMatch(/agora/);
  });
});
describe("more messages", () => {
  it("maps no_quote and an empty search", () => {
    expect(searchFailure(404, "no_quote")).toMatch(/busca de preços/);
    expect(emptySearchNote(0)).toBe("Não achei farmácias perto desse endereço.");
    expect(emptySearchNote(3)).toBeNull();
    expect(emptySearchNote(undefined)).toBeNull();
  });
});
