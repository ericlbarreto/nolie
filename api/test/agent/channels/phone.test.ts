import { describe, expect, it } from "vitest";
import { maskPhone, phoneKey, samePhone, toE164 } from "../../../src/agent/channels/whatsapp/phone.js";

describe("phoneKey", () => {
  it("is the digits of a Brazilian number without the ninth digit", () => {
    expect(phoneKey("+55 89 98816-1225")).toBe("558988161225");
    expect(phoneKey("558988161225")).toBe("558988161225"); // WhatsApp may send the number without the 9
    expect(phoneKey("5589988161225")).toBe("558988161225");
  });
  it("keeps other numbers as plain digits", () => {
    expect(phoneKey("+1 (737) 221-2163")).toBe("17372212163");
  });
});

describe("samePhone", () => {
  it("matches the same person with or without the ninth digit and any formatting", () => {
    expect(samePhone("+5589988161225", "558988161225")).toBe(true);
    expect(samePhone("+55 89 98816-1225", "5589988161225")).toBe(true);
    expect(samePhone("+5589988161225", "+5589988161226")).toBe(false);
    expect(samePhone("+5511988161225", "+5589988161225")).toBe(false);
  });
});

describe("maskPhone and toE164", () => {
  it("masks all but the edges", () => {
    expect(maskPhone("+5589988161225")).toBe("+55…25");
    expect(maskPhone("123")).toBe("…");
  });
  it("adds the plus of a WhatsApp id", () => {
    expect(toE164("5589988161225")).toBe("+5589988161225");
  });
});
