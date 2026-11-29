import { describe, expect, it } from "vitest";
import { topBarIdentity } from "./profile";

describe("topBarIdentity", () => {
  it("mode 0 keeps today's caregiver until (or without) the saved profile", () => {
    expect(topBarIdentity(undefined, false)).toEqual({ name: "Maria", relation: "Filha do Seu José", initial: "M" });
  });
  it("evaluator mode shows nothing until the saved profile arrives (never 'Maria' as the evaluator)", () => {
    expect(topBarIdentity(undefined, true)).toEqual({ name: "", relation: "", initial: "" });
  });
  it("the saved profile wins in both modes", () => {
    const saved = { name: "ana", relation: "Filha do Seu José" };
    expect(topBarIdentity(saved, true)).toEqual({ name: "ana", relation: "Filha do Seu José", initial: "A" });
    expect(topBarIdentity(saved, false)).toEqual({ name: "ana", relation: "Filha do Seu José", initial: "A" });
  });
});
