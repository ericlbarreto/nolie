import { describe, expect, it } from "vitest";
import { medicationBody } from "./check-card";

const options = [{ id: "med_1", name: "Losartana", dose: "50 mg" }];

describe("medicationBody", () => {
  it("is null until one is chosen or typed", () => {
    expect(medicationBody(null, "  ", options)).toBeNull();
  });
  it("sends the registry choice", () => {
    expect(medicationBody("med_1", "", options)).toMatchObject({ medication_id: "med_1" });
  });
  it("sends the typed name when nothing is chosen", () => {
    expect(medicationBody(null, " Dipirona ", options)).toMatchObject({ medication_name: "Dipirona" });
  });
});
