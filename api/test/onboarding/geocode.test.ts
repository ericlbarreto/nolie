import { expect, it } from "vitest";
import { suite } from "../voice/harness.js";
import { boot, useApiMongo } from "../voice/boot.js";
import { NominatimGate, parseReverse } from "../../src/onboarding/geocode.js";

useApiMongo();

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const HOUSE = { address: { road: "Rua Harmonia", house_number: "250", suburb: "Vila Madalena", city: "São Paulo", state: "São Paulo" } };

interface Call { url: string; init: RequestInit }
/** A fake Nominatim: records every call and answers with `answer`. */
function fake(answer: () => Response | Promise<Response> = () => json(HOUSE)) {
  const calls: Call[] = [];
  const fetchFake = async (url: string, init?: RequestInit) => { calls.push({ url, init: init ?? {} }); return answer(); };
  return { calls, fetch: fetchFake };
}

const post = (b: Awaited<ReturnType<typeof boot>>, body: unknown, ip = "203.0.113.7") =>
  b.app.inject({ method: "POST", url: "/api/onboarding/geocode", payload: body as object, headers: { "x-forwarded-for": ip } });
const COORDS = { lat: -23.5505, lon: -46.6333 };

suite("onboarding: reverse geocode for the signup address", () => {
  it("happy path: sends the User-Agent, language and coordinates, answers address and city, never cached", async () => {
    const f = fake();
    const b = await boot({ onboarding: true, geocode: { fetch: f.fetch } });
    const res = await post(b, COORDS);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ address: "Rua Harmonia, 250", city: "São Paulo" });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(f.calls).toHaveLength(1);
    const url = new URL(f.calls[0]!.url);
    expect(url.origin + url.pathname).toBe("https://nominatim.openstreetmap.org/reverse");
    expect(url.searchParams.get("lat")).toBe("-23.550500");
    expect(url.searchParams.get("lon")).toBe("-46.633300");
    expect(url.searchParams.get("format")).toBe("jsonv2");
    expect(url.searchParams.get("addressdetails")).toBe("1");
    expect(f.calls[0]!.init.headers).toMatchObject({ "user-agent": "nolie-demo", "accept-language": "pt-BR" });
  });

  it("does not need an access code (public like the rest of the signup)", async () => {
    const b = await boot({ onboarding: true, geocode: { fetch: fake().fetch } });
    expect((await post(b, COORDS)).statusCode).toBe(200);
  });

  it("the URL carries the coordinates with six decimals, never an exponent", async () => {
    const f = fake();
    const b = await boot({ onboarding: true, geocode: { fetch: f.fetch } });
    expect((await post(b, { lat: -8.0476123456789, lon: -34.877 })).statusCode).toBe(200);
    const url = new URL(f.calls[0]!.url);
    expect([url.searchParams.get("lat"), url.searchParams.get("lon")]).toEqual(["-8.047612", "-34.877000"]);
  });

  it("the gate, with a frozen clock: the callers wait 0, 1000 and 2000 ms; with two already waiting the next is refused", async () => {
    const sleeps: number[] = [];
    const wake: Array<() => void> = [];
    const sleep = (ms: number) => new Promise<void>((resolve) => { sleeps.push(ms); wake.push(resolve); });
    const gate = new NominatimGate({ intervalMs: 1000, maxWaiting: 2, now: () => 0, sleep });
    const first = gate.take();
    const second = gate.take();
    const third = gate.take();
    expect(await first).toBe(true); // its slot is now: no sleep
    expect(sleeps).toEqual([1000, 2000]);
    expect(await gate.take()).toBe(false); // busy: two are waiting
    for (const w of wake) w();
    expect([await second, await third]).toEqual([true, true]);
    // Once the queue is empty a caller is let in again (its turn after the ones before).
    const fourth = gate.take();
    expect(sleeps.at(-1)).toBe(3000);
    wake.at(-1)!();
    expect(await fourth).toBe(true);
  });

  it("parsing: town instead of city, no house number, no road", () => {
    expect(parseReverse({ address: { road: "Rua A", town: "Gravatá" } })).toEqual({ address: "Rua A", city: "Gravatá" });
    expect(parseReverse({ address: { village: "Vila", road: "Estrada B", house_number: "S/N" } })).toEqual({ address: "Estrada B, S/N", city: "Vila" });
    expect(parseReverse({ address: { pedestrian: "Calçadão", municipality: "Olinda" } })).toEqual({ address: "Calçadão", city: "Olinda" });
    expect(parseReverse({ address: { neighbourhood: "Boa Viagem", county: "Recife" } })).toEqual({ address: "Boa Viagem", city: "Recife" });
    expect(parseReverse({ address: { house_number: "10", city: "Recife" } })).toEqual({ address: "", city: "Recife" });
    expect(parseReverse({ address: { road: "Rua X" } })).toEqual({ address: "Rua X", city: "" });
    expect(parseReverse({ address: { country: "Brasil" } })).toBeUndefined();
    expect(parseReverse({ error: "Unable to geocode" })).toBeUndefined();
  });

  it("parsing: trims and cuts to the signup limits", () => {
    const r = parseReverse({ address: { road: `  ${"R".repeat(300)} `, city: "C".repeat(120) } })!;
    expect(r.address).toHaveLength(200);
    expect(r.city).toHaveLength(80);
  });

  it("a town and no road still answers 200 with the city", async () => {
    const b = await boot({ onboarding: true, geocode: { fetch: fake(() => json({ address: { town: "Gravatá" } })).fetch } });
    const res = await post(b, COORDS);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ address: "", city: "Gravatá" });
  });

  it("nothing found: 404 not_found", async () => {
    for (const answer of [() => json({ error: "Unable to geocode" }), () => json({ address: {} })]) {
      const b = await boot({ onboarding: true, geocode: { fetch: fake(answer).fetch } });
      const res = await post(b, COORDS);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not_found" });
    }
  });

  it("upstream 500, bad JSON and a network failure: 502 unavailable", async () => {
    const answers: Array<() => Response | Promise<Response>> = [
      () => json({}, 500),
      () => new Response("<html>", { status: 200 }),
      () => { throw new Error("ECONNRESET"); },
    ];
    for (const answer of answers) {
      const b = await boot({ onboarding: true, geocode: { fetch: fake(answer).fetch } });
      const res = await post(b, COORDS);
      expect(res.statusCode).toBe(502);
      expect(res.json()).toEqual({ error: "unavailable" });
    }
  });

  it("an upstream that does not answer in time: 504 timeout", async () => {
    const slow = async (_url: string, init?: RequestInit) => new Promise<Response>((_res, rej) => {
      init!.signal!.addEventListener("abort", () => rej(init!.signal!.reason));
    });
    const b = await boot({ onboarding: true, geocode: { fetch: slow, timeoutMs: 20 } });
    const res = await post(b, COORDS);
    expect(res.statusCode).toBe(504);
    expect(res.json()).toEqual({ error: "timeout" });
  });

  it("invalid bodies: 400 invalid_body and no upstream call", async () => {
    const f = fake();
    const b = await boot({ onboarding: true, geocode: { fetch: f.fetch } });
    const bad = [
      {}, { lat: 1 }, { lon: 1 }, { lat: "1", lon: "2" }, { lat: 91, lon: 0 }, { lat: -91, lon: 0 },
      { lat: 0, lon: 181 }, { lat: 0, lon: -181 }, { lat: null, lon: 0 }, [],
    ];
    for (const body of bad) {
      const res = await post(b, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json()).toEqual({ error: "invalid_body" });
    }
    const raw = await b.app.inject({ method: "POST", url: "/api/onboarding/geocode", payload: '{"lat":1e999,"lon":0}', headers: { "content-type": "application/json" } });
    expect(raw.statusCode).toBe(400);
    expect(f.calls).toHaveLength(0);
  });

  it("the edges of the ranges are valid", async () => {
    const b = await boot({ onboarding: true, geocode: { fetch: fake().fetch } });
    expect((await post(b, { lat: 90, lon: 180 })).statusCode).toBe(200);
    expect((await post(b, { lat: -90, lon: -180 })).statusCode).toBe(200);
  });

  it("one Nominatim request per second over everyone: callers queue for the next free slot", async () => {
    let t = 0;
    const sleeps: number[] = [];
    const stamps: number[] = [];
    const sleep = async (ms: number) => { sleeps.push(ms); const target = t + ms; await Promise.resolve(); t = Math.max(t, target); };
    const fetchFake = async () => { stamps.push(t); return json(HOUSE); };
    const b = await boot({ onboarding: true, geocode: { fetch: fetchFake, now: () => t, sleep } });
    const ips = ["198.51.100.1", "198.51.100.2", "198.51.100.3"];
    const res = await Promise.all(ips.map((ip) => post(b, COORDS, ip)));
    expect(res.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(sleeps).toEqual([1000, 1000]);
    expect(stamps).toEqual([0, 1000, 2000]);
    // After a quiet while the next one goes at once.
    t = 10_000;
    await post(b, COORDS, "198.51.100.4");
    expect(sleeps).toEqual([1000, 1000]);
    expect(stamps.at(-1)).toBe(10_000);
  });

  it("more than 3 waiting: 429 busy, and the ones in the queue still get answered", async () => {
    const waiting: Array<() => void> = [];
    const sleep = () => new Promise<void>((resolve) => { waiting.push(resolve); });
    const f = fake();
    const b = await boot({ onboarding: true, geocode: { fetch: f.fetch, now: () => 0, sleep } });
    const first = post(b, COORDS, "198.51.100.1"); // takes the free slot, no wait
    const queued = ["198.51.100.2", "198.51.100.3", "198.51.100.4"].map((ip) => post(b, COORDS, ip));
    await expect.poll(() => waiting.length).toBe(3);
    const refused = await post(b, COORDS, "198.51.100.5");
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toEqual({ error: "busy" });
    waiting.forEach((release) => release());
    const done = await Promise.all([first, ...queued]);
    expect(done.map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
    expect(f.calls).toHaveLength(4);
  });

  it("per client IP: 10 a minute, then 429 too_many; another IP and the next minute are fine", async () => {
    let t = 0;
    const f = fake();
    const b = await boot({ onboarding: true, geocode: { fetch: f.fetch, now: () => t, sleep: async (ms) => { t += ms; }, intervalMs: 0 } });
    for (let i = 0; i < 10; i++) expect((await post(b, COORDS, "198.51.100.9")).statusCode).toBe(200);
    const over = await post(b, COORDS, "198.51.100.9");
    expect(over.statusCode).toBe(429);
    expect(over.json()).toEqual({ error: "too_many" });
    expect(f.calls).toHaveLength(10);
    expect((await post(b, COORDS, "198.51.100.10")).statusCode).toBe(200);
    t = 61_000;
    expect((await post(b, COORDS, "198.51.100.9")).statusCode).toBe(200);
  });

  it("mode 0: the route does not exist", async () => {
    const f = fake();
    const b = await boot({ geocode: { fetch: f.fetch } });
    const res = await post(b, COORDS);
    expect(res.statusCode).toBe(404);
    expect(f.calls).toHaveLength(0);
  });
});
