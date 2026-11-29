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

const FORM = { name: "A", callee: null, wait_s: 60, address: "Rua A, 1", city: "Recife" };
const WA = "558188887777";

/** A first signup from WA, then a second start confirmed from WA (phone_in_use). Returns the second pending id. */
async function phoneInUse(o: Onboarding): Promise<string> {
  const first = await o.start(FORM, "1.1.1.1");
  if (!first.ok) throw new Error("start refused");
  expect(await o.confirm(WA, first.code)).toBe("Pronto! Pode voltar para a tela.");
  const second = await o.start(FORM, "1.1.1.1");
  if (!second.ok) throw new Error("start refused");
  await o.confirm(WA, second.code);
  expect(o.status(second.pending_id)).toEqual({ status: "phone_in_use", can_enter: true });
  return second.pending_id;
}

describe("Onboarding: enter", () => {
  it("a database error while adding the access hash leaves the pending enterable (no 409 forever)", async () => {
    const repo = new InMemoryRepository();
    const now = new Date("2026-11-29T10:00:00Z");
    const o = new Onboarding({ repo, settings, now: () => now, voice: () => undefined });
    const id = await phoneInUse(o);
    const add = repo.addDemoAccessHash.bind(repo);
    let fail = true;
    repo.addDemoAccessHash = async (personId, hash) => {
      if (fail) { fail = false; throw new Error("db down"); }
      return add(personId, hash);
    };
    await expect(o.enter(id)).rejects.toThrow("db down");
    expect(o.status(id)).toEqual({ status: "phone_in_use", can_enter: true });
    const session = await o.enter(id);
    expect(session?.access_code).toMatch(/\S/);
    expect(o.status(id)).toEqual({ status: "done" });
    // Still once only.
    expect(await o.enter(id)).toBeUndefined();
  });

  it("two enters at the same time give one session", async () => {
    const o = new Onboarding({ repo: new InMemoryRepository(), settings, now: () => new Date("2026-11-29T10:00:00Z"), voice: () => undefined });
    const id = await phoneInUse(o);
    const results = await Promise.all([o.enter(id), o.enter(id)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe("Onboarding: retire", () => {
  /** A confirmed signup; returns its session. */
  async function signedUp(o: Onboarding) {
    const s = await o.start(FORM, "1.1.1.1");
    if (!s.ok) throw new Error("start refused");
    await o.confirm(WA, s.code);
    const done = o.status(s.pending_id);
    if (!("access_code" in done)) throw new Error("no session");
    return done;
  }

  it("deactivates first, closes the sockets, then erases (voice, local, alert data)", async () => {
    const repo = new InMemoryRepository();
    const steps: string[] = [];
    let voiceCaregivers: string[] = [];
    const voice = { seed: async () => {}, retire: async (_p: string, c: string[]) => { voiceCaregivers = c; steps.push(`voice:${(await repo.getPerson(_p))?.demo?.active ? "active" : "inactive"}`); } };
    const forgotten: Array<[string, string[]]> = [];
    const o = new Onboarding({
      repo, settings, now: () => new Date("2026-11-29T10:00:00Z"), voice: () => voice,
      local: { forget: (personId, deviceIds) => { steps.push("local"); forgotten.push([personId, deviceIds]); } },
    });
    o.onRetire(() => steps.push("sockets"));
    const a = await signedUp(o);
    const retireDemoPerson = repo.retireDemoPerson.bind(repo);
    repo.retireDemoPerson = async (id, at) => { steps.push("repo"); return retireDemoPerson(id, at); };
    await o.retire(a.person_id);
    expect(steps).toEqual(["sockets", "voice:inactive", "local", "repo"]);
    expect(voiceCaregivers).toEqual([a.caregiver_id]);
    expect(forgotten).toEqual([[a.person_id, [a.device_id]]]);
    expect((await repo.getPerson(a.person_id))?.demo?.active).toBe(false);
    expect(await repo.listDevicesByPerson(a.person_id)).toEqual([]);
  });

  it("a crash in the erase still leaves the person inactive (the code opens nothing), and a retry finishes it", async () => {
    const repo = new InMemoryRepository();
    let crash = true;
    const calls: string[][] = [];
    const voice = { seed: async () => {}, retire: async (_p: string, c: string[]) => { calls.push(c); if (crash) { crash = false; throw new Error("crash"); } } };
    const forgotten: string[][] = [];
    const o = new Onboarding({ repo, settings, now: () => new Date("2026-11-29T10:00:00Z"), voice: () => voice, local: { forget: (_p, d) => forgotten.push(d) } });
    const a = await signedUp(o);
    await expect(o.retire(a.person_id)).rejects.toThrow("crash");
    expect(await o.session(a.access_code)).toBeUndefined();
    expect((await o.personOfAccess(a.access_code))?.demo?.active).toBe(false);
    await o.retire(a.person_id);
    // The retry still knew the caregivers and the wristband (they are deleted last).
    expect(calls).toEqual([[a.caregiver_id], [a.caregiver_id]]);
    expect(forgotten).toEqual([[a.device_id]]);
    expect(await repo.listMemberships(a.person_id)).toEqual([]);
  });
});
