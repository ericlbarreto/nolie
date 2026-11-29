import { describe, expect, it } from "vitest";
import { LEGACY_SPECIALTY, SPECIALTIES, specialtyChoice, specialtyLabel, toDoctorBody, validateDoctor } from "./doctors";

describe("validateDoctor", () => {
  it("asks for the name", () => expect(validateDoctor({ name: " ", specialty: "", phone: "+5581999990001" })).toBe("Digite o nome do médico."));
  it("asks for a sendable phone", () => expect(validateDoctor({ name: "Ana", specialty: "", phone: "123" })).toBe("Informe o telefone com DDD, por exemplo +55 81 99999-0001."));
  it("accepts a valid form", () => expect(validateDoctor({ name: "Ana", specialty: "geriatra", phone: "(81) 99999-0009" })).toBeNull());
});

describe("toDoctorBody", () => {
  it("sends the phone with a plus and trims", () => expect(toDoctorBody({ name: " Ana ", specialty: "", phone: "(81) 99999-0009" })).toEqual({ name: "Ana", specialty: "", phone: "+5581999990009" }));
});

describe("specialties", () => {
  it("keeps the canonical list, equal to the API's (api/src/voice/extract/rules.ts)", () => {
    expect([...SPECIALTIES]).toEqual([
      "cardiologista", "dentista", "ortopedista", "oftalmologista", "dermatologista", "neurologista", "geriatra", "urologista", "ginecologista",
      "endocrinologista", "psiquiatra", "pediatra", "fisioterapeuta", "clinico geral", "otorrinolaringologista", "nutricionista", "oncologista", "reumatologista",
    ]);
  });
  it("labels with accents", () => { expect(specialtyLabel("clinico geral")).toBe("Clínico geral"); expect(specialtyLabel("cardiologista")).toBe("Cardiologista"); });
});

describe("specialtyChoice (a doctor saved before the list existed)", () => {
  it("keeps a canonical value", () => expect(specialtyChoice("geriatra")).toEqual({ value: "geriatra", legacy: null }));
  it("no specialty is the empty option", () => {
    expect(specialtyChoice(null)).toEqual({ value: "", legacy: null });
    expect(specialtyChoice("  ")).toEqual({ value: "", legacy: null });
  });
  it("maps free text with case, accents or the field's name to the one canonical value", () => {
    expect(specialtyChoice("Cardiologia").value).toBe("cardiologista");
    expect(specialtyChoice("Clínico Geral").value).toBe("clinico geral");
    expect(specialtyChoice("clínica geral").value).toBe("clinico geral");
    expect(specialtyChoice("Geriatria").value).toBe("geriatra");
    expect(specialtyChoice("ORTOPEDIA").value).toBe("ortopedista");
    expect(specialtyChoice("Fisioterapia").value).toBe("fisioterapeuta");
    expect(specialtyChoice("otorrino").value).toBe("otorrinolaringologista");
    expect(specialtyChoice("Urologia").legacy).toBeNull();
  });
  it("anything else stays as an old value", () => {
    expect(specialtyChoice("Odontologia")).toEqual({ value: LEGACY_SPECIALTY, legacy: "Odontologia" });
    expect(specialtyChoice("Neurocirurgião")).toEqual({ value: LEGACY_SPECIALTY, legacy: "Neurocirurgião" });
  });
  it("an old value the user did not change is left alone when saving", () => {
    expect(toDoctorBody({ name: "Ana", specialty: LEGACY_SPECIALTY, phone: "(81) 99999-0009" })).toEqual({ name: "Ana", phone: "+5581999990009" });
    expect(toDoctorBody({ name: "Ana", specialty: "geriatra", phone: "(81) 99999-0009" }).specialty).toBe("geriatra");
  });
});
