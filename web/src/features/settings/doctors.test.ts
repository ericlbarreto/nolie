import { describe, expect, it } from "vitest";
import { SPECIALTIES, specialtyLabel, toDoctorBody, validateDoctor } from "./doctors";

describe("validateDoctor", () => {
  it("asks for the name", () => expect(validateDoctor({ name: " ", specialty: "", phone: "+5581999990001" })).toBe("Digite o nome do médico."));
  it("asks for a sendable phone", () => expect(validateDoctor({ name: "Ana", specialty: "", phone: "123" })).toBe("Informe o telefone com DDD, por exemplo +55 81 99999-0001."));
  it("accepts a valid form", () => expect(validateDoctor({ name: "Ana", specialty: "geriatra", phone: "(81) 99999-0009" })).toBeNull());
});

describe("toDoctorBody", () => {
  it("sends the phone with a plus and trims", () => expect(toDoctorBody({ name: " Ana ", specialty: "", phone: "(81) 99999-0009" })).toEqual({ name: "Ana", specialty: "", phone: "+5581999990009" }));
});

describe("specialties", () => {
  it("keeps the canonical list", () => { expect(SPECIALTIES).toHaveLength(18); expect(SPECIALTIES[0]).toBe("cardiologista"); });
  it("labels with accents", () => { expect(specialtyLabel("clinico geral")).toBe("Clínico geral"); expect(specialtyLabel("cardiologista")).toBe("Cardiologista"); });
});
