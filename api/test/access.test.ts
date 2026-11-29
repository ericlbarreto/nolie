import mongoose from "mongoose";
import { expect, it } from "vitest";
import { DEMO_PERSON_ID } from "../src/db/seed.js";
import { suite } from "./voice/harness.js";
import { boot, useApiMongo } from "./voice/boot.js";

/**
 * Evaluator mode (ONBOARDING_REQUIRED=1) denies everything by default: an evaluator's access code opens their own
 * Seu José and nothing else. Two evaluators sign up through the real flow (a WhatsApp message to Nolie) and every
 * route group is tried with A's code, with B's code and with no code.
 */
useApiMongo();

const DEMO_TOKEN = "demo-token-123456";
const LOCATION_TOKEN = "location-token-123456";
const FORM = { name: "Avaliador", callee: null, wait_s: 60, address: "Rua do Teste, 10", city: "Recife" };

type Booted = Awaited<ReturnType<typeof boot>>;
interface Session { person_id: string; caregiver_id: string; device_id: string; access_code: string }

async function signUp(b: Booted, wa: string, ip: string): Promise<Session> {
  const s = (await b.app.inject({ method: "POST", url: "/api/onboarding/start", payload: { ...FORM, name: `Avaliador ${wa.slice(-4)}` }, headers: { "x-forwarded-for": ip } })).json();
  await b.whatsapp!.inbound(wa, `NOLIE ${s.code}`);
  const done = (await b.app.inject({ method: "GET", url: `/api/onboarding/pending/${s.pending_id}` })).json();
  expect(done.status).toBe("done");
  return done as Session;
}

const bearer = (code: string) => ({ authorization: `Bearer ${code}` });

/** Two evaluators, an incident with a clip and a few voice rows of A's, for the matrix. */
async function world() {
  const b = await boot({ onboarding: true, demoToken: DEMO_TOKEN, locationToken: LOCATION_TOKEN });
  const A = await signUp(b, "558188887777", "203.0.113.7");
  const B = await signUp(b, "558177776666", "203.0.113.8");

  // An incident on A's wristband, with its clip.
  await b.app.incidents.handleDeviceEvent({ type: "fall_detected", device_id: A.device_id, id: "a-fall-1", impact_g: 8.9 });
  const [incident] = await b.repository.listIncidentsByPerson(A.person_id);
  const clipId = "clp_a1";
  b.app.clips.save({ type: "audio_start", device_id: A.device_id, clip_id: clipId, incident_ref: "a-fall-1", sample_rate: 16000, bits: 16, channels: 1, pre_ms: 0, post_ms: 30000 }, Buffer.alloc(32000, 1));
  await b.app.incidents.attachClip({ clip_id: clipId, device_id: A.device_id, incident_ref: "a-fall-1", seconds: 1 });

  // Voice rows of A's: a phrase, its message, a pending step, an appointment.
  const store = b.voice.store;
  const at = new Date(b.now().getTime() - 60_000).toISOString();
  await store.insertUtterance({ id: "utt_a1", elder_id: A.person_id, source: "watch", trigger: "button", recorded_at: at, transcript: "consulta dia 20", corrects_utterance_id: null, created_at: at, analysis_status: "done" });
  await store.insertEvent({ id: "evt_a1", utterance_id: "utt_a1", elder_id: A.person_id, type: "appointment", raw_quote: "consulta dia 20", confidence: 0.9, urgent: false, details: {}, status: "confirmed", occurred_at: at });
  await store.insertAction({ id: "act_a1", event_id: "evt_a1", elder_id: A.person_id, kind: "todo", status: "pending", payload: {}, execute_at: at, check_token: null, created_at: at, idempotency_key: "evt_a1:todo" });
  await store.insertAppointment({ id: "apt_a1", elder_id: A.person_id, title: "Cardiologista", starts_at: "2026-11-20T10:00:00-03:00", source_event_id: "evt_a1", created_at: at });
  // The Nolie agenda step of that message, done: the Painel shows its .ics link.
  await store.insertAction({ id: "act_a2", event_id: "evt_a1", elder_id: A.person_id, kind: "calendar", status: "pending", payload: {}, execute_at: at, check_token: null, created_at: at, idempotency_key: "evt_a1:calendar" });
  await mongoose.connection.db!.collection("voice_actions").updateOne({ _id: "act_a2" as never }, { $set: { status: "done", result: { label: "20/11 10:00", ics: "/api/voice/v1/appointments/apt_a1.ics" } } });
  return { b, A, B, incidentId: incident!.id, clipId };
}

type Req = { method: "GET" | "POST" | "PUT" | "DELETE"; url: string; payload?: object };

suite("evaluator mode: an access code opens only its own Seu José", () => {
  it("every route group: A's code 2xx, B's code 403, no code 401", async () => {
    const { b, A, B, incidentId, clipId } = await world();
    const p = A.person_id;
    const cg = A.caregiver_id;
    const groups: Array<[string, Req]> = [
      ["status", { method: "GET", url: `/api/persons/${p}/status` }],
      ["incident list", { method: "GET", url: `/api/persons/${p}/incidents` }],
      ["overview", { method: "GET", url: `/api/persons/${p}/overview` }],
      ["timeline", { method: "GET", url: `/api/persons/${p}/timeline` }],
      ["escalation policy", { method: "GET", url: `/api/persons/${p}/escalation-policy` }],
      ["location", { method: "POST", url: `/api/persons/${p}/location`, payload: { lat: -8.1, lng: -34.9 } }],
      ["family", { method: "GET", url: `/api/persons/${p}/family` }],
      ["messages", { method: "GET", url: `/api/persons/${p}/messages?range=week` }],
      ["one message", { method: "GET", url: `/api/persons/${p}/messages/evt_a1` }],
      ["tasks", { method: "GET", url: `/api/persons/${p}/tasks` }],
      ["insights", { method: "GET", url: `/api/persons/${p}/insights` }],
      ["members", { method: "GET", url: `/api/persons/${p}/members` }],
      ["home", { method: "GET", url: `/api/persons/${p}/home` }],
      ["medications", { method: "GET", url: `/api/persons/${p}/medications` }],
      ["doctors", { method: "GET", url: `/api/persons/${p}/doctors` }],
      ["profile", { method: "GET", url: `/api/persons/${p}/caregivers/${cg}/profile` }],
      ["agent preferences", { method: "GET", url: `/api/persons/${p}/agent/preferences?caregiver_id=${cg}` }],
      ["conversations", { method: "GET", url: `/api/persons/${p}/agent/conversations` }],
      ["consultations", { method: "GET", url: `/api/persons/${p}/consultations?caregiver_id=${cg}` }],
      ["incident", { method: "GET", url: `/api/incidents/${incidentId}` }],
      ["clip", { method: "GET", url: `/api/clips/${clipId}` }],
      ["clip audio", { method: "GET", url: `/api/clips/${clipId}/audio.wav` }],
      ["voice elder dashboard", { method: "GET", url: `/api/voice/v1/elders/${p}/dashboard` }],
      ["voice elder events", { method: "GET", url: `/api/voice/v1/elders/${p}/events` }],
      ["voice elder medications", { method: "GET", url: `/api/voice/v1/elders/${p}/medications` }],
      ["voice utterance", { method: "GET", url: `/api/voice/v1/utterances/utt_a1` }],
      ["voice appointment checklist", { method: "GET", url: `/api/voice/v1/appointments/apt_a1/checklist` }],
      ["voice appointment .ics", { method: "GET", url: `/api/voice/v1/appointments/apt_a1.ics` }],
      ["voice ingest (elder in the body)", { method: "POST", url: "/api/voice/v1/ingest/text?mode=async", payload: { elder_id: p, text: "dor no joelho" } }],
      ["voice ingest audio (elder in the query)", { method: "POST", url: `/api/voice/v1/ingest/audio?elder_id=${p}&mock_transcript=oi`, payload: {} }],
      ["voice action cancel", { method: "POST", url: "/api/voice/v1/actions/act_a1/cancel" }],
      ["incident ack", { method: "POST", url: `/api/incidents/${incidentId}/ack`, payload: { caregiver_id: cg } }],
      ["voice event reject", { method: "POST", url: "/api/voice/v1/events/evt_a1/reject" }],
    ];
    for (const [name, req] of groups) {
      const none = await b.app.inject({ ...req });
      expect(none.statusCode, `${name}: no code`).toBe(401);
      const other = await b.app.inject({ ...req, headers: bearer(B.access_code) });
      expect(other.statusCode, `${name}: B's code`).toBe(403);
      const demo = await b.app.inject({ ...req, headers: bearer(DEMO_TOKEN) });
      expect(demo.statusCode, `${name}: DEMO_TOKEN`).toBe(401);
      const own = await b.app.inject({ ...req, headers: bearer(A.access_code) });
      // The audio ingest gets no audio and the incident is still in triage: the route itself refuses (400, 409).
      if (name === "voice ingest audio (elder in the query)" || name === "incident ack") expect([401, 403], `${name}: A's code`).not.toContain(own.statusCode);
      else expect(own.statusCode, `${name}: A's code (${own.body.slice(0, 120)})`).toBeLessThan(300);
    }
  });

  it("A's code on B's Seu José, or on the fixed one, is 403 on every person route", async () => {
    const { b, A, B } = await world();
    for (const target of [B.person_id, DEMO_PERSON_ID]) {
      for (const url of [`/api/persons/${target}/status`, `/api/persons/${target}/messages`, `/api/persons/${target}/family`, `/api/voice/v1/elders/${target}/dashboard`, `/api/persons/${target}/location`]) {
        expect((await b.app.inject({ method: "GET", url, headers: bearer(A.access_code) })).statusCode, url).toBe(403);
      }
      expect((await b.app.inject({ method: "PUT", url: `/api/voice/v1/elders/${target}`, headers: bearer(A.access_code), payload: { name: "X" } })).statusCode).toBe(403);
    }
  });

  it("ids in the body or the query must be A's own: elder, caregiver, corrected phrase", async () => {
    const { b, A, B, incidentId } = await world();
    const h = bearer(A.access_code);
    const cases: Req[] = [
      { method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: B.person_id, text: "oi" } },
      { method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: A.person_id, text: "oi", corrects_utterance_id: "utt_b1" } },
      { method: "POST", url: `/api/voice/v1/ingest/audio?elder_id=${B.person_id}` },
      { method: "PUT", url: `/api/persons/${A.person_id}/agent/preferences`, payload: { caregiver_id: B.caregiver_id, feed: false } },
      { method: "GET", url: `/api/persons/${A.person_id}/agent/preferences?caregiver_id=${B.caregiver_id}` },
      { method: "GET", url: `/api/persons/${A.person_id}/caregivers/${B.caregiver_id}/profile` },
      { method: "PUT", url: `/api/persons/${A.person_id}/family/${B.caregiver_id}`, payload: { label: "x" } },
      { method: "POST", url: `/api/incidents/${incidentId}/ack`, payload: { caregiver_id: B.caregiver_id } },
    ];
    const at = b.now().toISOString();
    await b.voice.store.insertUtterance({ id: "utt_b1", elder_id: B.person_id, source: "watch", trigger: "button", recorded_at: at, transcript: "b", corrects_utterance_id: null, created_at: at, analysis_status: "done" });
    for (const req of cases) {
      const res = await b.app.inject({ ...req, headers: h });
      expect(res.statusCode, `${req.method} ${req.url} ${JSON.stringify(req.payload ?? {})}`).toBe(403);
    }
    // Nothing of B's changed.
    expect((await b.repository.listMemberships(B.person_id)).find((m) => m.caregiver_id === B.caregiver_id)?.label).not.toBe("x");
  });

  it("the clip and the .ics open from a signed link (the <audio src> and the download), for 30 minutes", async () => {
    const { b, A, B, incidentId, clipId } = await world();
    const view = (await b.app.inject({ method: "GET", url: `/api/incidents/${incidentId}`, headers: bearer(A.access_code) })).json();
    const url: string = view.clip.url;
    expect(url).toMatch(new RegExp(`^/api/clips/${clipId}/audio\\.wav\\?p=${A.person_id}&exp=\\d+&sig=[A-Za-z0-9_-]{43}$`));
    const audio = await b.app.inject({ method: "GET", url });
    expect(audio.statusCode).toBe(200);
    expect(audio.headers["content-type"]).toBe("audio/wav");
    expect(audio.rawPayload.length).toBe(44 + 32000);

    // Tampered, moved to another path, given to another person, or expired: refused.
    const tampered = url.replace(/sig=(.)/, (_m, c: string) => `sig=${c === "A" ? "B" : "A"}`);
    expect(tampered).not.toBe(url);
    expect((await b.app.inject({ method: "GET", url: tampered })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "GET", url: url.replace("/audio.wav", "") })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "GET", url: url.replace(`p=${A.person_id}`, `p=${B.person_id}`) })).statusCode).toBe(401);
    // A signature opens only the audio and the .ics, not a JSON route of the same person.
    const sig = url.slice(url.indexOf("?"));
    expect((await b.app.inject({ method: "GET", url: `/api/persons/${A.person_id}/status${sig}` })).statusCode).toBe(401);

    // The Painel's .ics link of the agenda step is signed the same way.
    const messages = (await b.app.inject({ method: "GET", url: `/api/persons/${A.person_id}/messages?range=week`, headers: bearer(A.access_code) })).json();
    const ics: string = messages.items.find((m: { id: string }) => m.id === "evt_a1").agenda.ics;
    expect(ics).toMatch(/^\/api\/voice\/v1\/appointments\/apt_a1\.ics\?p=.+&exp=\d+&sig=/);
    const cal = await b.app.inject({ method: "GET", url: ics });
    expect(cal.statusCode).toBe(200);
    expect(cal.headers["content-type"]).toContain("text/calendar");
    const detail = (await b.app.inject({ method: "GET", url: `/api/persons/${A.person_id}/messages/evt_a1`, headers: bearer(A.access_code) })).json();
    expect(detail.plan.steps.find((s: { kind: string }) => s.kind === "calendar").link).toMatch(/\.ics\?p=.+&sig=/);

    b.adv(31 * 60);
    expect((await b.app.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "GET", url: ics })).statusCode).toBe(401);
  });

  it("an evaluator who left is refused (401), and the other one keeps working", async () => {
    const { b, A, B } = await world();
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(A.access_code) })).statusCode).toBe(200);
    expect((await b.app.inject({ method: "GET", url: `/api/persons/${A.person_id}/status`, headers: bearer(A.access_code) })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "GET", url: `/api/persons/${B.person_id}/status`, headers: bearer(B.access_code) })).statusCode).toBe(200);
  });

  it("DEMO_TOKEN and LOCATION_TOKEN open nothing; malformed codes are 401", async () => {
    const { b, A } = await world();
    for (const token of [DEMO_TOKEN, LOCATION_TOKEN, "", "x", `${A.access_code}x`]) {
      expect((await b.app.inject({ method: "GET", url: `/api/persons/${A.person_id}/location`, headers: bearer(token) })).statusCode, token).toBe(401);
      expect((await b.app.inject({ method: "POST", url: `/api/persons/${A.person_id}/location`, headers: bearer(token), payload: { lat: 1, lng: 1 } })).statusCode, token).toBe(401);
    }
  });

  it("the public list needs no code; test routes and live channels are closed", async () => {
    const { b, A } = await world();
    const open: Req[] = [
      { method: "GET", url: "/health" },
      { method: "GET", url: "/api/onboarding/config" },
      { method: "GET", url: "/api/voice/health" },
      { method: "GET", url: "/api/voice/c/chk_unknown" },
      { method: "POST", url: "/api/voice/v1/check/chk_unknown/confirm" },
      { method: "GET", url: "/api/voice/oauth/google/callback?state=x" },
      { method: "GET", url: "/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-123&hub.challenge=42" },
    ];
    for (const req of open) {
      const res = await b.app.inject(req);
      expect([401, 403], `${req.method} ${req.url}`).not.toContain(res.statusCode);
    }
    // The voice module's reset is a test route: refused even for the evaluator's own Seu José.
    expect((await b.app.inject({ method: "POST", url: "/api/voice/v1/dev/reset", headers: bearer(A.access_code), payload: { elder_id: A.person_id } })).statusCode).toBe(403);
    // Speech synthesis needs a code (it costs money), any evaluator's.
    expect((await b.app.inject({ method: "POST", url: "/api/voice/v1/tts", payload: { text: "oi" } })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "POST", url: "/api/voice/v1/tts", headers: bearer(A.access_code), payload: { text: "oi" } })).statusCode).not.toBe(403);
    // The live channels' upgrade passes: the socket's first message carries the code (test/ws-isolation.test.ts).
    expect([401, 403]).not.toContain((await b.app.inject({ method: "GET", url: "/ws/dashboard" })).statusCode);
  });

  it("the public /api/voice/health says only that it is up and which recogniser runs (no queue counts across evaluators, no dev tools)", async () => {
    const b = await boot({ onboarding: true });
    const res = await b.app.inject({ method: "GET", url: "/api/voice/health" });
    expect(res.statusCode).toBe(200);
    // `stt` stays: with the mock recogniser the phone listens with the browser's own (web/src/features/pulseira/voice.ts).
    expect(res.json()).toEqual({ ok: true, stt: "mock" });
    const deepgram = await boot({ onboarding: true, env: { DEEPGRAM_API_KEY: "dg-test" } });
    expect((await deepgram.app.inject({ method: "GET", url: "/api/voice/health" })).json()).toEqual({ ok: true, stt: "deepgram" });
    // Mode "0" keeps the details.
    const zero = await boot({});
    const details = (await zero.app.inject({ method: "GET", url: "/api/voice/health" })).json();
    expect(details.ok).toBe(true);
    expect(details.queue).toBeDefined();
    expect(details).toHaveProperty("dev_tools");
  });

  it("only the CORS preflight skips the guard: an explicit OPTIONS route needs a code like any other", async () => {
    const b = await boot({ onboarding: true });
    // CORS answers every OPTIONS before routing, except on a route that turns it off: there only the guard stands.
    b.app.options("/api/something-options", { config: { cors: false } }, async () => ({ leaked: true }));
    const A = await signUp(b, "558188887777", "203.0.113.7");
    expect((await b.app.inject({ method: "OPTIONS", url: "/api/something-options" })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "OPTIONS", url: "/api/something-options", headers: bearer(A.access_code) })).statusCode).toBe(403);
    // A browser preflight of a guarded route is still answered by CORS, with no code.
    const preflight = await b.app.inject({ method: "OPTIONS", url: `/api/persons/${A.person_id}/status`, headers: { origin: "http://localhost:5173", "access-control-request-method": "GET" } });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });

  it("a route nobody classified is 403 even with a valid code", async () => {
    const b = await boot({ onboarding: true });
    b.app.get("/api/something-new", async () => ({ leaked: true }));
    b.app.get("/ws/something-new", { websocket: true }, () => undefined);
    const A = await signUp(b, "558188887777", "203.0.113.7");
    expect((await b.app.inject({ method: "GET", url: "/api/something-new", headers: bearer(A.access_code) })).statusCode).toBe(403);
    expect((await b.app.inject({ method: "GET", url: "/api/something-new" })).statusCode).toBe(401);
    // Only the three live channels are public at the upgrade; any other /ws path is closed.
    expect((await b.app.inject({ method: "GET", url: "/ws/something-new", headers: bearer(A.access_code) })).statusCode).toBe(403);
    expect((await b.app.inject({ method: "GET", url: "/ws/something-new" })).statusCode).toBe(401);
  });

  it('mode "0" is unchanged: DEMO_TOKEN opens the routes, the clip needs nothing', async () => {
    const b = await boot({ demoToken: DEMO_TOKEN });
    expect((await b.app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/status` })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/status`, headers: bearer(DEMO_TOKEN) })).statusCode).toBe(200);
    expect((await b.app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/messages`, headers: bearer(DEMO_TOKEN) })).statusCode).toBe(200);
    expect((await b.app.inject({ method: "POST", url: "/api/voice/v1/tts", payload: { text: "oi" } })).statusCode).toBe(401);
    const devices = await b.repository.listDevicesByPerson(DEMO_PERSON_ID);
    b.app.clips.save({ type: "audio_start", device_id: devices[0]!.device_id, clip_id: "clp_0", sample_rate: 16000, bits: 16, channels: 1, pre_ms: 0, post_ms: 0 }, Buffer.alloc(320, 1));
    expect((await b.app.inject({ method: "GET", url: "/api/clips/clp_0/audio.wav" })).statusCode).toBe(200);
  });
});

suite("evaluator mode: a signed link never lands in the server log", () => {
  const capture = () => {
    const lines: string[] = [];
    return { lines, log: { write: (line: string) => { lines.push(line); } } };
  };

  it("the request lines keep the method and the path, never the query string (p, exp, sig)", async () => {
    const { lines, log } = capture();
    const b = await boot({ onboarding: true, log });
    const A = await signUp(b, "558188887777", "203.0.113.7");
    const store = b.voice.store;
    const at = b.now().toISOString();
    await store.insertAppointment({ id: "apt_log", elder_id: A.person_id, title: "Consulta", starts_at: "2026-11-20T10:00:00-03:00", source_event_id: "evt_x", created_at: at });
    const url = b.app.signedUrl!("/api/voice/v1/appointments/apt_log.ics", A.person_id);
    const sig = new URL(url, "http://x").searchParams.get("sig")!;
    expect(sig.length).toBeGreaterThan(20);
    lines.length = 0;

    expect((await b.app.inject({ method: "GET", url })).statusCode).toBe(200);
    expect((await b.app.inject({ method: "GET", url: `${url}x` })).statusCode).toBe(401); // a bad signature is logged the same way
    const requests = lines.map((l) => JSON.parse(l) as { req?: { method: string; url: string; remoteAddress?: string } }).filter((l) => l.req);
    expect(requests.map((l) => [l.req!.method, l.req!.url])).toEqual([
      ["GET", "/api/voice/v1/appointments/apt_log.ics"],
      ["GET", "/api/voice/v1/appointments/apt_log.ics"],
    ]);
    expect(requests[0]!.req).toHaveProperty("remoteAddress"); // the other default fields stay
    const all = lines.join("\n");
    expect(all).not.toContain(sig);
    expect(all).not.toMatch(/sig=|exp=|[?&]p=/);
  });

  it('mode "0" keeps Fastify\'s default request log (with the query string)', async () => {
    const { lines, log } = capture();
    const b = await boot({ log });
    expect((await b.app.inject({ method: "GET", url: "/health?probe=1" })).statusCode).toBe(200);
    const request = lines.map((l) => JSON.parse(l) as { req?: { url: string } }).find((l) => l.req);
    expect(request!.req!.url).toBe("/health?probe=1");
  });
});
