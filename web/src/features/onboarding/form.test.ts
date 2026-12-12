import { describe, expect, it } from "vitest";
import { emptySignup, formatCode, pendingOutcome, startError, toStartBody, validateSignup, waitLabel, WAIT_OPTIONS, type SignupForm } from "./form";

const filled: SignupForm = {
  ...emptySignup,
  name: "  Ana Ribeiro ",
  address: " Rua Harmonia, 250 - Vila Madalena ",
  city: " São Paulo ",
};

describe("validateSignup", () => {
  it("accepts the short form with the evaluator getting the call", () => {
    expect(validateSignup(filled)).toEqual({});
  });

  it("asks for the name, the address and the city", () => {
    expect(validateSignup(emptySignup)).toEqual({
      name: "Digite o seu nome.",
      address: "Digite o endereço do Seu José.",
      city: "Digite a cidade.",
    });
    expect(validateSignup({ ...filled, name: "   " }).name).toBe("Digite o seu nome.");
    expect(validateSignup({ ...filled, address: "ab" }).address).toBe("Digite o endereço do Seu José.");
    expect(validateSignup({ ...filled, city: "S" }).city).toBe("Digite a cidade.");
  });

  it("refuses what the server would refuse for being too long", () => {
    expect(validateSignup({ ...filled, name: "a".repeat(81) }).name).toBe("Nome muito longo.");
    expect(validateSignup({ ...filled, address: "a".repeat(201) }).address).toBe("Endereço muito longo.");
    expect(validateSignup({ ...filled, city: "a".repeat(81) }).city).toBe("Nome da cidade muito longo.");
  });

  it("checks the other person only when they get the call", () => {
    expect(validateSignup({ ...filled, calleeName: "", calleePhone: "x" })).toEqual({});
    expect(validateSignup({ ...filled, other: true })).toEqual({
      calleeName: "Digite o nome de quem recebe a ligação.",
      calleePhone: "Informe o telefone com DDD, por exemplo +55 11 91234-5678.",
    });
    expect(validateSignup({ ...filled, other: true, calleeName: "Pedro", calleePhone: "11 91234-5678" })).toEqual({});
    expect(validateSignup({ ...filled, other: true, calleeName: "Pedro", calleePhone: "1234" }).calleePhone).toBeDefined();
  });

  it("only takes the waits the server knows", () => {
    expect(validateSignup({ ...filled, waitS: 45 }).waitS).toBe("Escolha um dos tempos.");
    for (const w of WAIT_OPTIONS) expect(validateSignup({ ...filled, waitS: w }).waitS).toBeUndefined();
  });
});

describe("toStartBody", () => {
  it("trims, and sends no callee when the evaluator gets the call", () => {
    expect(toStartBody({ ...filled, calleeName: "Pedro", calleePhone: "11912345678" })).toEqual({
      name: "Ana Ribeiro",
      callee: null,
      wait_s: 5,
      address: "Rua Harmonia, 250 - Vila Madalena",
      city: "São Paulo",
    });
  });

  it("sends the other person with the phone in international format", () => {
    expect(toStartBody({ ...filled, other: true, calleeName: " Pedro Ribeiro ", calleePhone: "(11) 91234-5678", waitS: 30 })).toMatchObject({
      callee: { name: "Pedro Ribeiro", phone: "+5511912345678" },
      wait_s: 30,
    });
    expect(toStartBody({ ...filled, other: true, calleeName: "Pedro", calleePhone: "+351 912 345 678" }).callee?.phone).toBe("+351912345678");
  });
});

describe("waitLabel and formatCode", () => {
  it("names each wait as the screen shows it", () => {
    expect(WAIT_OPTIONS.map(waitLabel)).toEqual(["na hora", "5 s", "30 s", "1 min", "2 min", "3 min", "5 min"]);
    expect(emptySignup.waitS).toBe(5); // the call 5 s after the message by default (final demo)
  });

  it("splits the code in two groups of three", () => {
    expect(formatCode("482913")).toBe("482 913");
    expect(formatCode("12")).toBe("12");
  });
});

describe("startError", () => {
  it("tells the slots apart from a busy hour and a failure", () => {
    expect(startError(503, "slots_full")).toEqual({ kind: "slots_full" });
    expect(startError(429, "too_many_signups")).toEqual({ kind: "message", text: "Muitos cadastros nesta hora. Tente de novo em alguns minutos." });
    expect(startError(0, undefined)).toEqual({ kind: "message", text: "Não deu para falar com a Nolie agora. Confira a internet e tente de novo." });
    expect(startError(400, "invalid_body")).toEqual({ kind: "message", text: "Confira os campos e tente de novo." });
    expect(startError(500, undefined)).toEqual({ kind: "message", text: "Algo deu errado do nosso lado. Tente de novo em instantes." });
  });
});

describe("pendingOutcome", () => {
  const deadline = 1_000_000;
  const before = deadline - 1;
  const payload = { person_id: "person_x", caregiver_id: "cg_x", device_id: "dev_x", access_code: "ACC-123", confirmed_phone_masked: "•••7777" };

  it("keeps waiting until the message arrives, and gives up at the deadline", () => {
    expect(pendingOutcome({ status: "waiting" }, before, deadline)).toEqual({ kind: "wait" });
    expect(pendingOutcome({ status: "waiting" }, deadline, deadline)).toEqual({ kind: "expired" });
  });

  it("opens the session once the WhatsApp confirmed, with the number that confirmed", () => {
    expect(pendingOutcome({ status: "done", ...payload }, before, deadline)).toEqual({
      kind: "done",
      session: { personId: "person_x", caregiverId: "cg_x", deviceId: "dev_x", accessCode: "ACC-123", confirmedPhoneMasked: "•••7777" },
    });
    // Even past the deadline: the evaluator already confirmed, the session must not be lost.
    expect(pendingOutcome({ status: "done", ...payload }, deadline + 5, deadline).kind).toBe("done");
  });

  it("says the session went elsewhere when the done answer carries none", () => {
    expect(pendingOutcome({ status: "done" }, before, deadline)).toEqual({ kind: "lost" });
    expect(pendingOutcome({ status: "done", person_id: "p" }, before, deadline)).toEqual({ kind: "lost" });
  });

  it("offers the existing signup only while it can be entered", () => {
    expect(pendingOutcome({ status: "phone_in_use", can_enter: true }, before, deadline)).toEqual({ kind: "phone_in_use" });
    expect(pendingOutcome({ status: "phone_in_use", can_enter: false }, before, deadline)).toEqual({ kind: "expired" });
  });

  it("maps the other endings", () => {
    expect(pendingOutcome({ status: "expired" }, before, deadline)).toEqual({ kind: "expired" });
    expect(pendingOutcome({ status: "slots_full" }, before, deadline)).toEqual({ kind: "slots_full" });
  });

  it("keeps waiting on an answer it does not understand (until the deadline)", () => {
    expect(pendingOutcome(null, before, deadline)).toEqual({ kind: "wait" });
    expect(pendingOutcome({ status: "novo" }, before, deadline)).toEqual({ kind: "wait" });
    expect(pendingOutcome(undefined, deadline, deadline)).toEqual({ kind: "expired" });
  });
});
