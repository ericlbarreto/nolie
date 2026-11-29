import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "../../src/db/memory.js";
import { Onboarding, WRONG_GUESS_ALERT_PER_HOUR } from "../../src/onboarding/service.js";

const settings = { secret: "s".repeat(32), whatsappNumber: "+5511912345678", maxActive: 20, signupsPerHour: 30, signupsPerIpPerHour: 5, startsPerHour: 300 };

describe("Onboarding: wrong codes over every sender", () => {
  it("counts wrong guesses of all senders and warns once when the hour goes above the threshold", async () => {
    const logs: string[] = [];
    let now = new Date("2026-11-29T10:00:00Z");
    const o = new Onboarding({ repo: new InMemoryRepository(), settings, now: () => now, voice: () => undefined, log: (m) => logs.push(m) });
    await o.start({ name: "A", callee: null, wait_s: 60, address: "Rua A, 1", city: "Recife" }, "1.1.1.1");
    // One guess per sender, so the per-sender limit never kicks in; there is no global block.
    const guess = (i: number) => o.confirm(`55819${String(i).padStart(8, "0")}`, "999999");
    for (let i = 0; i < WRONG_GUESS_ALERT_PER_HOUR; i++) await guess(i);
    expect(o.wrongGuessesLastHour()).toBe(WRONG_GUESS_ALERT_PER_HOUR);
    expect(logs.filter((l) => l.includes("wrong verification codes"))).toEqual([]);
    expect(await guess(1000)).toBe("Esse código não vale mais. Gere um novo na tela.");
    expect(logs.filter((l) => l.includes("wrong verification codes"))).toHaveLength(1);
    for (let i = 1001; i < 1010; i++) await guess(i);
    expect(logs.filter((l) => l.includes("wrong verification codes"))).toHaveLength(1);
    // An hour later the count starts again.
    now = new Date(now.getTime() + 3_600_001);
    expect(o.wrongGuessesLastHour()).toBe(0);
  });
});
