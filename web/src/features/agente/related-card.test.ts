import { describe, expect, it } from "vitest";
import { relatedDay, relatedSummary, relatedTopic } from "./related-card";

describe("related card helpers", () => {
  it("writes the day as weekday and date, in Brasília time", () => {
    expect(relatedDay("2026-11-25T15:00:00.000Z")).toBe("quarta, 25/11");
    expect(relatedDay("2026-11-23T01:00:00.000Z")).toBe("domingo, 22/11"); // 22h on Sunday in Brasília, already Monday in UTC
  });

  it("summarizes the week only when it came up more than once", () => {
    expect(relatedSummary(3)).toBe("3ª vez em 7 dias");
    expect(relatedSummary(1)).toBeNull();
    expect(relatedSummary(undefined)).toBeNull();
  });

  it("names what the recados share", () => {
    const u = { medication: null, exam: null, when: null, body_part: "joelho", symptom: null };
    expect(relatedTopic(u)).toBe("joelho");
    expect(relatedTopic({ ...u, symptom: "tontura" })).toBe("tontura");
    expect(relatedTopic(undefined)).toBeNull();
  });
});
