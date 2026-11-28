import { describe, expect, it } from "vitest";
import type { FamilyMember } from "@nolie/shared";
import { allowedChannels, CHANNEL_LABEL, familyError, moveStep, pronoun, stepLine, validatePolicy, waitLabel } from "./family";

const member = (over: Partial<FamilyMember>): FamilyMember => ({
  caregiver_id: "cg_maria", name: "Maria", phone: "+5581999990001", label: "filha", is_owner: true, receive_whatsapp: true, receive_call: true, ...over,
});

describe("moveStep", () => {
  const steps = ["a", "b", "c"];
  it("moves a step up and down", () => {
    expect(moveStep(steps, 1, -1)).toEqual(["b", "a", "c"]);
    expect(moveStep(steps, 1, 1)).toEqual(["a", "c", "b"]);
  });
  it("leaves the list as it is at the edges", () => {
    expect(moveStep(steps, 0, -1)).toEqual(steps);
    expect(moveStep(steps, 2, 1)).toEqual(steps);
  });
  it("does not change the list it was given", () => {
    moveStep(steps, 0, 1);
    expect(steps).toEqual(["a", "b", "c"]);
  });
});

describe("allowedChannels", () => {
  it("follows the two switches", () => {
    expect(allowedChannels({ receive_whatsapp: false, receive_call: true })).toEqual(["phone_call"]);
    expect(allowedChannels({ receive_whatsapp: true, receive_call: false })).toEqual(["whatsapp_message"]);
    expect(allowedChannels({ receive_whatsapp: true, receive_call: true })).toEqual(["whatsapp_message", "phone_call"]);
    expect(allowedChannels({ receive_whatsapp: false, receive_call: false })).toEqual([]);
  });
  it("has a label for each channel", () => {
    expect(CHANNEL_LABEL).toEqual({ whatsapp_message: "WhatsApp", phone_call: "Ligação" });
  });
});

describe("validatePolicy", () => {
  const maria = member({ receive_call: false });
  it("asks for at least one step", () => {
    expect(validatePolicy([], [maria])).toBe("Escolha pelo menos uma pessoa para ser avisada.");
  });
  it("refuses a call to someone who does not take calls", () => {
    expect(validatePolicy([{ caregiver_id: "cg_maria", channel: "phone_call", wait_s: 120 }], [maria])).toBe("Maria não recebe ligação. Ligue o interruptor dela ou troque o canal.");
  });
  it("refuses a WhatsApp to someone with WhatsApp off", () => {
    const pedro = member({ caregiver_id: "cg_pedro", name: "Pedro", label: "filho", receive_whatsapp: false });
    expect(validatePolicy([{ caregiver_id: "cg_pedro", channel: "whatsapp_message", wait_s: 60 }], [pedro])).toBe("Pedro não recebe WhatsApp. Ligue o interruptor dele ou troque o canal.");
  });
  it("refuses someone who left the family", () => {
    expect(validatePolicy([{ caregiver_id: "cg_x", channel: "whatsapp_message", wait_s: 60 }], [maria])).toBe("Uma pessoa da ordem não está mais na família. Remova esse passo.");
  });
  it("refuses more than 6 steps", () => {
    const step = { caregiver_id: "cg_maria", channel: "whatsapp_message" as const, wait_s: 60 };
    expect(validatePolicy(Array(7).fill(step), [maria])).toBe("A ordem tem no máximo 6 passos.");
  });
  it("accepts a valid order", () => {
    expect(validatePolicy([{ caregiver_id: "cg_maria", channel: "whatsapp_message", wait_s: 120 }], [maria])).toBeNull();
  });
});

describe("pronoun", () => {
  it("guesses from the relation, she by default", () => {
    expect(pronoun("filho")).toBe("ele");
    expect(pronoun("neto")).toBe("ele");
    expect(pronoun("pai")).toBe("ele");
    expect(pronoun("filha")).toBe("ela");
    expect(pronoun("")).toBe("ela");
  });
});

describe("labels", () => {
  it("writes the wait and the step line", () => {
    expect(waitLabel(30)).toBe("30 s");
    expect(waitLabel(120)).toBe("2 min");
    expect(stepLine(1, "Maria", "whatsapp_message", 120)).toBe("1. Maria · WhatsApp · espera 2 min");
  });
});

describe("familyError", () => {
  it("says what each refusal means", () => {
    expect(familyError("cannot_remove_owner")).toBe("Quem é responsável pelo cadastro não pode ser removido.");
    expect(familyError("last_whatsapp")).toBe("Alguém da família precisa receber os avisos no WhatsApp.");
    expect(familyError("last_step")).toBe("Essa pessoa é a única na ordem dos avisos. Coloque outra pessoa na ordem antes.");
    expect(familyError("phone_in_use")).toBe("Esse telefone já é de outra pessoa da família.");
  });
  it("has a fallback for anything else", () => {
    expect(familyError("something_new")).toBe("Não consegui salvar agora.");
    expect(familyError(undefined)).toBe("Não consegui salvar agora.");
  });
});
