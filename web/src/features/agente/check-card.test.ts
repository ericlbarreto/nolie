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

import { ApiCodeError } from "../../lib/api";
import { checkErrorMessage, doneCopy } from "./check-card";

describe("check card copy", () => {
  it("tells confirmed from rejected", () => {
    expect(doneCopy("confirmed")).toBe("Pronto. O agente vai seguir.");
    expect(doneCopy("rejected")).toBe("Pronto. O agente não vai fazer nada com esse recado.");
  });
  it("maps 409 not_waiting to its own text, others to the generic ones", () => {
    expect(checkErrorMessage(new ApiCodeError(409, "x", "not_waiting"))).toBe("Outra pessoa já conferiu esse recado.");
    expect(checkErrorMessage(new ApiCodeError(0, "x", undefined))).toBe("Sem conexão com o servidor. Nada foi salvo.");
  });
});
