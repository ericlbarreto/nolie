import { describe, expect, it } from "vitest";
import { formatPhone, isSendablePhone, phoneDigits } from "./phone";

describe("phone mask", () => {
  it("formats a Brazilian mobile typed without country code", () => {
    expect(formatPhone("81999990001")).toBe("+55 81 99999-0001");
    expect(phoneDigits("81999990001")).toBe("5581999990001");
  });
  it("formats a landline and partial input", () => {
    expect(formatPhone("8133330001")).toBe("+55 81 3333-0001");
    expect(formatPhone("819")).toBe("+55 81 9");
    expect(formatPhone("")).toBe("");
  });
  it("keeps an already international number", () => {
    expect(formatPhone("+55 (81) 99999-0001")).toBe("+55 81 99999-0001");
    expect(formatPhone("+351912345678")).toBe("+351912345678");
  });
  it("says whether the server can send to it", () => {
    expect(isSendablePhone("+55 81 99999-0001")).toBe(true);
    expect(isSendablePhone("81 99999-0001")).toBe(true);
    expect(isSendablePhone("+55 81 9")).toBe(false);
  });
});
