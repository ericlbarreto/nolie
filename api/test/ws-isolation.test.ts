import { afterEach, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { suite } from "./voice/harness.js";
import { boot, useApiMongo } from "./voice/boot.js";

/**
 * Evaluator mode (ONBOARDING_REQUIRED=1): the live channels speak only for the evaluator's own Seu José. A socket
 * opens with no header (a browser cannot send one) and its first message is `{type:"auth", access}`; nothing is read
 * before it, and a refused or missing code closes the socket with 4401. Two evaluators sign up through the real flow
 * and nothing of one reaches the other's dashboard; the wristband socket is pinned to the evaluator's own wristband.
 */
useApiMongo();

const FORM = { name: "Avaliador", callee: null, wait_s: 60, address: "Rua do Teste, 10", city: "Recife" };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Booted = Awaited<ReturnType<typeof boot>>;
interface Session { person_id: string; caregiver_id: string; device_id: string; access_code: string }
type Live = { source: string; event: Record<string, unknown> & { type: string } };

async function signUp(b: Booted, wa: string, ip: string): Promise<Session> {
  const s = (await b.app.inject({ method: "POST", url: "/api/onboarding/start", payload: { ...FORM, name: `Avaliador ${wa.slice(-4)}` }, headers: { "x-forwarded-for": ip } })).json();
  await b.whatsapp!.inbound(wa, `NOLIE ${s.code}`);
  const done = (await b.app.inject({ method: "GET", url: `/api/onboarding/pending/${s.pending_id}` })).json();
  expect(done.status).toBe("done");
  return done as Session;
}

const running: Booted[] = [];
afterEach(async () => {
  for (const b of running.splice(0)) await b.app.close();
}, 10_000);

async function listening(b: Booted): Promise<string> {
  running.push(b);
  await b.app.listen({ port: 0, host: "127.0.0.1" });
  const address = b.app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return `ws://127.0.0.1:${address.port}`;
}

/** A client socket that records every message and how it closed. */
interface Client { ws: WebSocket; messages: Live[]; closed: Promise<number>; send: (m: object) => void }

function connect(url: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: Live[] = [];
    const closed = new Promise<number>((done) => ws.once("close", (code) => done(code)));
    ws.on("message", (data, isBinary) => { if (!isBinary) messages.push(JSON.parse(data.toString())); });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error(`${url}: no upgrade within 3 s`)); }, 3000);
    ws.once("open", () => { clearTimeout(timer); resolve({ ws, messages, closed, send: (m) => ws.send(JSON.stringify(m)) }); });
    ws.once("error", (error) => { clearTimeout(timer); reject(error); });
  });
}

/** Opens `path` and sends the access code first, the way the web app does. */
async function authed(base: string, path: string, access: string): Promise<Client> {
  const c = await connect(`${base}${path}`);
  c.send({ type: "auth", access });
  await sleep(80); // the code is checked against the database
  return c;
}

/** Resolves with the close code, or "open" if the socket is still open after `ms`. */
const closeOf = (c: Client, ms = 1000) => Promise.race([c.closed, sleep(ms).then(() => "open" as const)]);

/** Whether a live message is about this evaluator's Seu José (or their wristband). */
function belongsTo(m: Live, s: Session): boolean {
  const e = m.event;
  if (e.type === "incident_updated") return (e.incident as { person_id: string }).person_id === s.person_id;
  if (e.type === "voice_updated") return e.person_id === s.person_id;
  if (typeof e.device_id === "string") return e.device_id === s.device_id;
  return false;
}

async function world() {
  const b = await boot({ onboarding: true });
  const A = await signUp(b, "558188887777", "203.0.113.7");
  const B = await signUp(b, "558177776666", "203.0.113.8");
  const base = await listening(b);
  return { b, A, B, base };
}

suite("evaluator mode: the live channels speak only for the evaluator's Seu José", () => {
  it("two evaluators: each dashboard gets only its own wristband, incident, voice and location", async () => {
    const { b, A, B, base } = await world();
    const dashA = await authed(base, "/ws/dashboard", A.access_code);
    const dashB = await authed(base, "/ws/dashboard", B.access_code);
    const devA = await authed(base, "/ws/device", A.access_code);
    const phoneA = await authed(base, "/ws/phone", A.access_code);

    // A's wristband: a heartbeat and a fall (the incident, its status and the raw events go out).
    devA.send({ type: "heartbeat", device_id: A.device_id, battery: 80 });
    devA.send({ type: "fall_detected", id: "a-fall-1", device_id: A.device_id, impact_g: 8.9 });
    // A's phone location, over the socket and over HTTP; a voice update for A.
    phoneA.send({ type: "location", lat: -8.05, lng: -34.88, captured_at: b.now().toISOString() });
    expect((await b.app.inject({ method: "POST", url: `/api/persons/${A.person_id}/location`, headers: { authorization: `Bearer ${A.access_code}` }, payload: { lat: -8.06, lng: -34.89 } })).statusCode).toBe(200);
    b.app.voice!.deps.notify?.(A.person_id);
    await sleep(600);

    const typesA = new Set(dashA.messages.map((m) => m.event.type));
    for (const t of ["heartbeat", "fall_detected", "incident_updated", "device_status", "location"]) expect(typesA, t).toContain(t);
    expect(dashA.messages.filter((m) => m.event.type === "location")).toHaveLength(2);
    for (const m of dashA.messages) if (m.event.type !== "location") expect(belongsTo(m, A), JSON.stringify(m)).toBe(true);
    // Nothing of A's reached B: B's dashboard is silent.
    expect(dashB.messages, JSON.stringify(dashB.messages)).toEqual([]);

    // And the other way round.
    const devB = await authed(base, "/ws/device", B.access_code);
    const before = dashA.messages.length;
    devB.send({ type: "sos", id: "b-sos-1", device_id: B.device_id });
    await sleep(400);
    expect(dashB.messages.some((m) => m.event.type === "sos")).toBe(true);
    for (const m of dashB.messages) expect(belongsTo(m, B), JSON.stringify(m)).toBe(true);
    expect(dashA.messages.slice(before)).toEqual([]);

    // Something of the fixed Seu José (mode "0" demo data) reaches no evaluator.
    b.app.voice!.deps.notify?.("person-001");
    await sleep(400);
    expect(dashA.messages.slice(before)).toEqual([]);
    expect(dashB.messages.every((m) => belongsTo(m, B))).toBe(true);
  });

  it("the wristband socket is pinned to the evaluator's own wristband: another device_id closes it (4403)", async () => {
    const { b, A, B, base } = await world();
    const dashB = await authed(base, "/ws/dashboard", B.access_code);
    // Only yesterday's fall every new Seu José comes with (seed-history.ts).
    const before = await b.repository.listIncidentsByPerson(B.person_id);

    // A later message that claims B's wristband.
    const devA = await authed(base, "/ws/device", A.access_code);
    devA.send({ type: "heartbeat", device_id: A.device_id });
    devA.send({ type: "fall_confirmed", id: "spoof-1", device_id: B.device_id, impact_g: 9 });
    expect(await closeOf(devA)).toBe(4403);

    // An auth that names B's wristband.
    const devA2 = await connect(`${base}/ws/device`);
    devA2.send({ type: "auth", access: A.access_code, device_id: B.device_id });
    expect(await closeOf(devA2)).toBe(4403);

    // A clip that claims B's wristband.
    const devA3 = await authed(base, "/ws/device", A.access_code);
    devA3.send({ type: "audio_start", device_id: B.device_id, clip_id: "clp_spoof", sample_rate: 16000, bits: 16, channels: 1, pre_ms: 0, post_ms: 0 });
    expect(await closeOf(devA3)).toBe(4403);

    await sleep(200);
    expect(await b.repository.listIncidentsByPerson(B.person_id)).toEqual(before);
    expect(dashB.messages).toEqual([]);
  });

  it("a wristband socket that closes while its wristband is looked up never takes the live socket's commands", async () => {
    const { b, A, base } = await world();
    const live = await authed(base, "/ws/device", A.access_code);
    // The next lookup of A's wristbands waits until the socket asking for it is gone.
    const original = b.repository.listDevicesByPerson.bind(b.repository);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    b.repository.listDevicesByPerson = async (personId: string) => { await gate; return original(personId); };
    try {
      const dying = await connect(`${base}/ws/device`);
      dying.send({ type: "auth", access: A.access_code });
      await sleep(80);
      dying.ws.close();
      await dying.closed;
      await sleep(50);
      release();
      await sleep(80);
    } finally {
      b.repository.listDevicesByPerson = original;
    }
    // A command for A's wristband still reaches the socket that is open.
    b.app.commands.enqueue(A.device_id, { name: "ring", args: { seconds: 3 } });
    await sleep(100);
    expect(live.messages.some((m) => (m as unknown as { type: string }).type === "command")).toBe(true);
  });

  it("no auth, a wrong code, or anything before the code closes the socket with 4401 and reads nothing", async () => {
    const { b, A, base } = await world();
    const dashA = await authed(base, "/ws/dashboard", A.access_code);
    const before = await b.repository.listIncidentsByPerson(A.person_id);

    for (const path of ["/ws/dashboard", "/ws/device", "/ws/phone"]) {
      const wrong = await connect(`${base}${path}`);
      wrong.send({ type: "auth", access: "not-a-code" });
      expect(await closeOf(wrong), `${path}: wrong code`).toBe(4401);

      const garbage = await connect(`${base}${path}`);
      garbage.ws.send("not json");
      expect(await closeOf(garbage), `${path}: not json`).toBe(4401);

      const binary = await connect(`${base}${path}`);
      binary.ws.send(Buffer.alloc(8));
      expect(await closeOf(binary), `${path}: binary first`).toBe(4401);
    }

    // A wristband event before the code: refused, and nothing was handled.
    const early = await connect(`${base}/ws/device`);
    early.send({ type: "fall_confirmed", id: "early-1", device_id: A.device_id, impact_g: 9 });
    expect(await closeOf(early)).toBe(4401);
    const phone = await connect(`${base}/ws/phone`);
    phone.send({ type: "location", lat: 1, lng: 1, captured_at: b.now().toISOString() });
    expect(await closeOf(phone)).toBe(4401);
    await sleep(200);
    expect(await b.repository.listIncidentsByPerson(A.person_id)).toEqual(before);
    expect(dashA.messages).toEqual([]);

    // Any other /ws path stays closed at the upgrade.
    const other = new WebSocket(`${base}/ws/something-else`);
    const status = await new Promise<number>((resolve) => {
      setTimeout(() => { other.terminate(); resolve(0); }, 3000);
      other.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      other.once("open", () => resolve(101));
      other.once("error", () => resolve(-1));
    });
    expect([401, 403, 404]).toContain(status);
  });

  it("a socket that never sends the code is closed with 4401 after 5 seconds", async () => {
    const { base } = await world();
    const silent = await connect(`${base}/ws/dashboard`);
    expect(await closeOf(silent, 4000)).toBe("open");
    expect(await closeOf(silent, 2500)).toBe(4401);
  }, 20_000);

  it("leaving closes every socket of that evaluator with 4401; the other one keeps going", async () => {
    const { b, A, B, base } = await world();
    const dashA = await authed(base, "/ws/dashboard", A.access_code);
    const devA = await authed(base, "/ws/device", A.access_code);
    const phoneA = await authed(base, "/ws/phone", A.access_code);
    const dashB = await authed(base, "/ws/dashboard", B.access_code);

    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: { authorization: `Bearer ${A.access_code}` } })).statusCode).toBe(200);
    expect(await closeOf(dashA)).toBe(4401);
    expect(await closeOf(devA)).toBe(4401);
    expect(await closeOf(phoneA)).toBe(4401);
    expect(await closeOf(dashB, 200)).toBe("open");

    // The old code opens no new socket.
    const again = await connect(`${base}/ws/dashboard`);
    again.send({ type: "auth", access: A.access_code });
    expect(await closeOf(again)).toBe(4401);
  });

  it("every message on an authenticated socket is use of the demo (last_used_at, at most every 10 minutes)", async () => {
    const { b, A, B, base } = await world();
    const lastUsed = async (s: Session) => (await b.repository.getPerson(s.person_id))?.demo?.last_used_at?.getTime();
    const signedUp = b.now().getTime();
    const devA = await authed(base, "/ws/device", A.access_code);
    const phoneA = await authed(base, "/ws/phone", A.access_code);
    const dashA = await authed(base, "/ws/dashboard", A.access_code);

    b.adv(86_400);
    const day = b.now().getTime();
    devA.send({ type: "heartbeat", device_id: A.device_id, battery: 80 });
    await vi.waitFor(async () => expect(await lastUsed(A)).toBe(day));
    b.adv(5 * 60);
    phoneA.send({ type: "location", lat: -8.05, lng: -34.88, captured_at: b.now().toISOString() });
    await sleep(100);
    expect(await lastUsed(A)).toBe(day); // throttled
    b.adv(6 * 60);
    const later = b.now().getTime();
    phoneA.send({ type: "location", lat: -8.05, lng: -34.88, captured_at: b.now().toISOString() });
    await vi.waitFor(async () => expect(await lastUsed(A)).toBe(later));
    b.adv(11 * 60);
    dashA.send({ type: "ping" });
    await vi.waitFor(async () => expect(await lastUsed(A)).toBe(b.now().getTime()));
    // Only the socket's own evaluator.
    expect(await lastUsed(B)).toBe(signedUp);
  });

  it('mode "0" is unchanged: no auth message, every dashboard gets every wristband', async () => {
    const b = await boot({});
    const base = await listening(b);
    const dash = await connect(`${base}/ws/dashboard`);
    const dev = await connect(`${base}/ws/device`);
    await sleep(50);
    dev.send({ type: "sos", id: "s-1", device_id: "wristband-001" });
    await sleep(300);
    expect(dash.messages.some((m) => m.event.type === "sos")).toBe(true);
    expect(await closeOf(dash, 100)).toBe("open");
  });
});
