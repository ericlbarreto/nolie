# Virtual Wristband on a Real Phone Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Opening `/pulseira` on a phone turns it into Seu José's wristband for real (Flow A): it listens all the time, detects or simulates a fall, asks "Você está bem?", sends the answer or confirms the fall when nobody answers, records the 30 s clip and shares the phone's location — and everything appears live on the Painel and Agente.

**Architecture:** `/pulseira` stays the only wristband screen (Paper design). With the API on, it uses small modules in `web/src/features/pulseira/`: `device.ts` (speaks `/ws/device` like the firmware, ported from `api/tools/fake-wristband.ts`), `mic.ts` (one microphone stream + one AudioContext for the whole page), `vad.ts`/`ack.ts`/`voice.ts` (listening logic ported from Mateus's `api/voice/lab/watch.html`, without TTS and without the idle stop), `location.ts` (geolocation → `POST /location`), `motion.ts` (fall detector), `clip.ts` (30 s PCM clip). The route wires them into the existing state machine. Without `VITE_API_URL` everything stays the local demo of today. A phone reaches the app through one HTTPS origin: Vite proxies `/api` and `/ws` to the API; for rehearsals a Cloudflare quick tunnel exposes Vite.

**Tech Stack:** React 19 + Vite, browser APIs (WebSocket, getUserMedia, MediaRecorder, AudioWorklet, DeviceMotionEvent, Geolocation, Wake Lock), Vitest in Node (pure functions only — no jsdom in `web/`); API Fastify + Zod.

**Spec:** conversation of 2026-11-24 and the three independent plan reviews (technical, product, executability) of the same day. Decisions: D12 (jury tests the virtual wristband), D13 (always listening, no tap-to-talk), D11 (30 s clip from the detection), Q4 (no rooms: phone location or home address). Docs: `docs/03-fall-detection.md`, `docs/23-phone-connection.md`, `docs/24-api-contract-draft.md`, `docs/25-product-and-hackathon.md`, `docs/26-features-and-frontend.md`, `docs/10-privacy-lgpd-security.md`. Code facts this plan relies on are cited inline with file:line.

## Scope: the two flows

- **Flow A — demo without the wristband (this plan):** the phone running `/pulseira` *is* the wristband and the locator. One device, one page.
- **Flow B — with the real wristband (documentation only):** the M5Stick listens, detects and alarms over Wi-Fi; it has no GPS. The elder's phone is only the locator and must report in the background, which a web page cannot do; the path is an iPhone Shortcut automation (or a future app) posting `POST /api/persons/:id/location` (`docs/23`, proposal P9 — still unverified on an iPhone). The server joins both by person. Documented in Task 9, no code.
- **No spoken output anywhere:** the ElevenLabs TTS of the lab watch (`/v1/tts`) is not ported; acks are text on screen.
- **One wristband active at a time** for the person during a demo. The server joins a second device's fall to the first device's open incident as a repeat (`api/src/alerts/incident/service.ts:147-150`); handling two live wristbands is out of scope.

## Global Constraints

- pt-BR product text, English code/commits; report, never diagnose; synthetic data only; secrets never in the repo (`AGENTS.md`).
- Without `VITE_API_URL`, `/pulseira`, `/painel`, `/alerta` behave exactly as today.
- `api/voice/lab/*` and `/voice-lab` are not touched: we port logic, we do not move or delete it.
- Never invent device data: no battery at all on the virtual wristband (user, 2026-11-24: iPhone has no Battery API, so it is not used on any phone), no fake room, no fake location, no fake sensor values (the simulated fall sends no `fall_checked`).
- The caregiver's phone never sends location; only `/pulseira`, after the "Compartilhar localização" tap and the browser permission. A "Parar de compartilhar" control exists (`docs/23`: consent and an off switch).
- Every voice call uses `elder_id = PERSON_ID` (`person_seu_jose`), never the lab's `elder_jose` (`watch.html:68` only works because `api/src/voice/lab.ts:17` rewrites it), goes to `${API_URL}/api/voice/v1/...` and sends `Authorization: Bearer ${VITE_API_TOKEN}` when set (`api/src/voice/routes.ts:61-70`).
- No new dependencies in `web/package.json` (the AudioWorklet lives in `web/public/`).
- Area owners and approvers (`docs/14`): `/pulseira`, `web/` = Robério. `shared/src/events.ts`, `api/src/db/seed.ts`, `api/src/routes/dashboard.ts`, incidents = **Eric (approves Task 2 before merge)**. `api/src/voice`, `api/voice/lab` = **Mateus (informed; nothing of his is edited)**.

## Decisions taken in this plan (logged in `docs/11` by Task 9)

1. **Silent fall:** when the countdown ends with no answer, the page sends `fall_confirmed` — the server has no triage timer; the firmware does the same (`firmware/wristband/wristband.ino:356-360`; `api/src/alerts/incident/state-machine.ts:224-241`). Without it the incident stays in `alarm` forever.
2. **Countdown length** = `triage_wait_s` from `GET /api/persons/:id/escalation-policy` (`api/src/routes/policy.ts:18`), 20 when missing; it starts at the alarm (after `fall_checked` with `calm: true`), like the firmware's ALARM mode. No copy hard-codes "30 s" for the answer window (30 s is the clip only, D11).
3. **Always listening (D13):** listening starts by itself after the "Começar" tap and never stops on idle. A/B only answer an open ack (Certo / Corrigir).
4. **No battery on the virtual wristband** (user, 2026-11-24): `heartbeat.battery` becomes optional (additive change at `shared/src/events.ts:61`; `service.ts:76-81` and `deviceStatusSchema` already handle a missing value) so the phone's heartbeats are accepted; the page never reads or sends a battery level (no Battery API), and `/pulseira` shows no battery in either mode. The physical wristband keeps reporting its battery.
5. **Permissions:** one "Começar" tap enables motion (iOS `DeviceMotionEvent.requestPermission()` is the first call in the handler), then the microphone, unlocks audio and requests a screen wake lock. Location is a separate, optional tap.
6. **"Estou bem, foi engano" after help was triggered is hidden with the API on** (a device cannot cancel once escalating, `state-machine.ts:233`; false alarm is a caregiver action). The screen shows "Se foi engano, avise a família pelo telefone."
8. **Reset stays available until the final delivery** (user, 2026-11-24): "Limpar relatos" on `?dev=1` works during development and rehearsals; for the final jury link it is hidden by running the API with `DEV_TOOLS=0` (the panel already hides the button on 403). Not a blocker now.
7. **The place comes from the phone locator** (user, 2026-11-24): the real phone test and the demo run with `SEED_ADDRESS=0` in both seeds, so an alert shows the phone's location or "Local não informado". One fictional address (`Rua das Flores, 120, Centro`, São Paulo) remains only for unit tests and runs without the flag. Consequence: with no address, the pharmacy search has no anchor until it uses the phone location (follow-up, Mateus).

## Open decisions for the team (not blocking Wave 0–1)

- **Jury link:** decided (user, 2026-11-24) — option C, a hosted deploy (web on Vercel, API on Render, Mongo Atlas), done **after** this plan in its own plan. This plan targets the local test with a real phone through the quick tunnel. The repo freezes on 30/11 23h59 (`docs/25`); go/no-go on **28/11**.
- **One fictional address in both seeds** (today "Rua das Flores, 120, Centro" and "Rua das Acácias, 120") — Mateus + Eric.
- **OpenAI STT and browser audio:** `openaiTranscriber` names every upload `janela.wav` / `audio/wav` (`api/src/voice/providers.ts:23`), so webm/mp4 from MediaRecorder would fail on that provider. The local `api/.env.voice` already uses Deepgram (passes the mime, `providers.ts:51`), so this only matters if the deploy switches to OpenAI — tell Mateus.

## Review Focus

- **Silent fall:** no answer within `triage_wait_s` sends `fall_confirmed` exactly once (Task 7 reducer test `timeout emits fall_confirmed`).
- **Network drop mid-fall:** events resent every 3 s and on reconnect until acked, never duplicated; an `{type:"error","invalid event"}` drops the event (Task 3 tests).
- **Permission denied** (mic, motion, location): the screen says what is off and how to fix it, and buttons still work (pure state mappers `micErrorState`, `motionErrorState`, `geoErrorState`, tested in Tasks 4–6).
- **Fall while a phrase is being analysed:** the fall wins; segmenting pauses; the microphone stays open and feeds the clip (Task 7 test).
- **Location older than 6 h / API restarted:** not sent as fresh — `captured_at` is the reading's time (Task 5 test `toReport`); the alert falls back to the home address (server rule `PHONE_LOCATION_MAX_AGE_S`).

---

## Wave 0 (first, alone)

### Task 1: One HTTPS origin for the phone

**Files:** Modify `web/vite.config.ts`, `web/src/lib/api.ts`, `web/src/lib/api.test.ts`, `web/.env.example`. Create `docs/28-test-on-a-phone.md`.

**Produces (`web/src/lib/api.ts`):**
- `export function resolveApiUrl(raw: string | undefined, origin: string | undefined): string | undefined` — `"same-origin"` → `origin`; otherwise `raw` without trailing `/`; otherwise `undefined`. `API_URL = resolveApiUrl(import.meta.env.VITE_API_URL, globalThis.location?.origin)` so every existing caller works unchanged.
- `export function wsUrl(path: string): string` — `API_URL` with `^http` → `ws`, plus `path`.
- `export const DEVICE_ID = import.meta.env.VITE_DEVICE_ID || "wristband-001"` (the phone stands in for the seeded wristband; one wristband active at a time).
- `export const LOCATION_TOKEN = import.meta.env.VITE_LOCATION_TOKEN || undefined`.
- `export function apiPostRaw<T>(path: string, body: Blob, contentType: string): Promise<T>` — bearer like `call()`, errors as `ApiCodeError` like `codedCall`.

- [ ] **Step 1: Failing tests** in `api.test.ts` (existing `load()` pattern): `resolveApiUrl("same-origin","https://x.trycloudflare.com") === "https://x.trycloudflare.com"`; `resolveApiUrl("http://localhost:4000/", undefined) === "http://localhost:4000"`; `resolveApiUrl(undefined,"https://x") === undefined`; with `VITE_API_URL=https://x.trycloudflare.com`, `wsUrl("/ws/device") === "wss://x.trycloudflare.com/ws/device"`; `apiPostRaw` sends `content-type: audio/webm` and the bearer header.
- [ ] **Step 2:** `cd web && ./node_modules/.bin/vitest run src/lib/api.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `vite.config.ts` via `loadEnv`: `server.proxy = { "/api": API_PROXY_TARGET, "/ws": { target: API_PROXY_TARGET, ws: true } }` with `API_PROXY_TARGET` default `http://localhost:4000` (worktrees use 4001–4003); `server.allowedHosts = [".trycloudflare.com"]`; same for `preview`. HMR is not required on the phone.
- [ ] **Step 4:** tests + `./node_modules/.bin/tsc --noEmit` → PASS.
- [ ] **Step 5: `docs/28`** (English, short): `brew install cloudflared`; API with `api/.env.voice` (needs `MONGODB_URI`, a Deepgram key for speech); web with `VITE_API_URL=same-origin`; `cloudflared tunnel --url http://localhost:5173`; open `https://…trycloudflare.com/pulseira` on the phone, `/painel` on the laptop. If the first load gets HTTP 429 (quick tunnels cap in-flight requests), use `vite build && vite preview --port 5173`. **Security for anything public:** set `DEMO_TOKEN` (and `VITE_API_TOKEN`), keep `DEV_ENDPOINTS=0` and `DEV_TOOLS=0`, leave `LOCATION_TOKEN` unset or set `VITE_LOCATION_TOKEN`, stop the tunnel afterwards, synthetic data only. **Phone:** open in Safari or Chrome (not inside WhatsApp/Instagram), set Auto-Lock to "Never".
- [ ] **Step 6: Real-device spike (day 1):** through the tunnel, a real iPhone and a real Android open `/painel` with live data and a scratch page can get mic + motion + location permission. Record the result in `docs/28`.
- [ ] **Step 7: Commit** `git add web/vite.config.ts web/src/lib/api.ts web/src/lib/api.test.ts web/.env.example docs/28-test-on-a-phone.md && git commit -m "feat(web): same-origin API and a recipe to test on a phone"`.

## Wave 1 (parallel worktrees; files do not overlap)

### Task 2: API — optional battery, one demo address, test without address (Eric/Mateus informed)

User decisions (2026-11-24): the phone **uses the seeded `wristband-001`** (no second device, no overview change); battery becomes optional; one fictional address for seeds/tests; the real test and the demo take the place from the phone locator, so they run with `SEED_ADDRESS=0`.

**Files:** Modify `shared/src/events.ts`, `api/src/db/seed.ts`, `api/src/voice/seed.ts`, `api/src/voice/index.ts`, `api/src/app.ts`, `api/src/server.ts`, `api/src/scripts/seed.ts`, `api/src/config.ts`, `api/.env.voice.example`. Test: `api/test/db/seed.test.ts`, `api/test/config.test.ts`, `api/test/voice/wiring.test.ts`.

- [ ] **Failing tests:** `heartbeat` without `battery` parses (`deviceMessageSchema`) and updates `last_seen_at` without touching `battery`; both seeds write the same address `DEMO_ADDRESS = { address: "Rua das Flores, 120, Centro", city: "São Paulo" }` (the voice elder's `city` is no longer null, which also fixes the known `wiring.test.ts` failure); `seedDemoData(repo, {}, { address: false })` and `seedVoiceDemo(store, id, { address: false })` on an empty database write no address; an existing address is kept; `loadConfig({ SEED_ADDRESS: "0" }).SEED_ADDRESS === "0"`.
- [ ] **Implement:** `battery` optional; one shared constant for the address used by both seeds; `opts.address` threaded from `server.ts:12`, `scripts/seed.ts` and `registerVoice` via `SEED_ADDRESS: z.enum(["0","1"]).default("1")`; document in `api/.env.voice.example` that the phone test uses `SEED_ADDRESS=0` (with no address, the pharmacy search has no anchor — using the phone location for it is a follow-up for Mateus).
- [ ] Run `cd api && npx tsc --noEmit && MONGO_MEMORY=1 npx vitest run` → all PASS. Commit `feat(api): optional battery, one demo address and a seed without address`. PR note for Eric (heartbeat, seed) and Mateus (voice seed).

### Task 3: Device client — `web/src/features/pulseira/device.ts`

Port the outbox of `api/tools/fake-wristband.ts` and the firmware rules (`firmware/wristband/config.h:13` ACK retry 3 s).

**Consumes:** Task 1 `wsUrl`, `DEVICE_ID`; types `DeviceEvent`, `ServerCommand` from `@nolie/shared`.
**Produces:**
```ts
type DeviceEventBody = DistributiveOmit<DeviceEvent, "id" | "device_id" | "boot_id" | "seq" | "device_ms">;
interface ClipWriter { clipId: string; write(pcm: Int16Array): void; end(): Promise<void> }
function createDeviceClient(o: {
  url: string; deviceId: string;
  onCommand(c: ServerCommand): void;
  onStatus(s: "connecting" | "online" | "offline"): void;
  WebSocketImpl?: typeof WebSocket;            // tests inject a fake
}): { send(e: DeviceEventBody): string; startClip(m: { incident_ref?: string }): ClipWriter; lastAckedId(): string | undefined; close(): void };
```
Rules: ids `${bootId}-${seq}` (`bootId = crypto.randomUUID().slice(0,8)`), `device_ms = Math.round(performance.now())`; heartbeat `{ type: "heartbeat" }` (never with `battery`) right after each open and every 30 s; outbox resent in seq order on open and every 3 s while unacked; drop on `{type:"ack", id}` or `{type:"error", message:"invalid event"}`; commands acked with `{type:"command_ack", device_id, id}`, deduplicated by id (the server re-sends on reconnect); reconnect backoff 1 s doubling to 15 s. Clip: `audio_start { clip_id: "clip-<boot>-<seq>", incident_ref, sample_rate: 16000, bits: 16, channels: 1, pre_ms: 0, post_ms: 30000 }`, binary frames ≤ 3200 bytes, `audio_end { clip_id, bytes }` with the exact byte total; PCM kept in memory until `{type:"ack", id: clipId}` and the whole clip re-sent with the same `clip_id` after a reconnect (the server discards half clips, `api/src/ws/device.ts:142-145`). Create the client inside an effect with cleanup (StrictMode mounts twice).

- [ ] **Failing tests** (`device.test.ts`, fake WebSocket + fake timers): `resends until ack, once` (send, close, reopen → same id re-sent; ack, reopen → nothing); `resent after 3 s without ack on an open socket`; `error drops the event`; `acks commands once` (frame `{type:"command",id:"c1",name:"ring",args:{seconds:3},expires_at}` twice → one `onCommand`, two `command_ack`); `heartbeat is sent on open and every 30 s and never carries battery`; `ids increase per boot` (`${boot}-1`, `${boot}-2`); `clip frames are ≤ 3200 bytes and audio_end.bytes equals their sum`; `clip re-sent after a reconnect until acked`.
- [ ] Run `cd web && ./node_modules/.bin/vitest run src/features/pulseira/device.test.ts` → FAIL; implement; → PASS; `tsc --noEmit` clean.
- [ ] Commit `git add web/src/features/pulseira/device.ts web/src/features/pulseira/device.test.ts` → `feat(web): the virtual wristband speaks the device protocol`.

### Task 4: Listening — `mic.ts`, `vad.ts`, `ack.ts`, `voice.ts`

Port of `api/voice/lab/watch.html` (calls from line 128, constants line 70, mic/VAD 181-232, A/B 246-254). **Kept:** VAD constants, one MediaRecorder per phrase (`audio/webm;codecs=opus` → `audio/webm` → `audio/mp4`), async ingest + polling, ack window with Certo/Corrigir and `corrects_utterance_id`, text fallback, Chrome SpeechRecognition fallback when STT is `mock` (Chrome desktop/Android only, detected via public `GET /api/voice/health`), auto-confirm of an empty result (`watch.html:139`), queue count. **Dropped on purpose:** TTS, the per-phrase debug list and raw JSON, the 1 s actions polling, the start/stop session by A and the 90 s idle stop (D13).

**Consumes:** Task 1 `apiPostRaw`, `apiPost`, `apiGet`, `PERSON_ID`.
**Produces:**
- `mic.ts`: `openMic(): Promise<{ stream: MediaStream; ctx: AudioContext }>` (single stream/context for the page; `getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })`); `micErrorState(e: unknown): "denied" | "unavailable"`.
- `vad.ts`: `createSegmenter(o?: Partial<{ endpointMs: 1400; maxSegMs: 30000; minSpeechMs: 350; leadSilenceMs: 8000; floorMs: 500 }>): { step(rms: number, nowMs: number): "none" | "start" | "send" | "discard" }` — threshold `max(0.01, median(floor) * 3)`.
- `ack.ts`: `ackReducer(state, action)` with actions `result { utteranceId, result, now }`, `pressA`, `pressB`, `tick { now }`; emits `confirm(eventIds)` / `reject(eventIds)`; window = `(result.commit_in_seconds ?? 10) * 1000`.
- `voice.ts`: `useVoice(mic: { stream; ctx } | undefined): { state: "off" | "listening" | "analysing" | "window" | "correcting" | "denied"; level: number; queued: number; ack?: { title: string; subtitle: string; urgent: boolean; needsConfirmation: boolean; secondsLeft: number }; pressA(): void; pressB(): void; sendText(t: string): void; pause(): void; resume(): void }`. `pause()` stops segmenting only (never the tracks); an open segment is discarded; `resume()` starts a fresh one.
- Calls: `POST /api/voice/v1/ingest/audio?elder_id=${PERSON_ID}&source=pulseira-web&trigger=button&recorded_at=…&mode=async[&corrects_utterance_id=…]` (raw blob, its mime type); `GET /api/voice/v1/utterances/:id` every 400 ms up to 60 times (after that the screen says "Não consegui entender agora."); `POST /api/voice/v1/events/:id/confirm|reject`; `POST /api/voice/v1/ingest/text?mode=async` `{ elder_id, source, text, corrects_utterance_id? }`.

- [ ] **Failing tests:** `vad.test.ts` — 5 ticks of 0.001 then 10 of 0.05 then silence → `"send"` 1400 ms after the last loud tick; 3 loud ticks (300 ms) then silence → `"discard"`; 8000 ms of silence → `"discard"`; 301 loud ticks → `"send"` at 30000 ms. `ack.test.ts` — `pressA` in the window emits confirm for every event id and closes; `pressB` emits reject and sets `correctNext = utteranceId`; a tick past the window closes it with no emit; missing `commit_in_seconds` → 10 s; empty result (no events, empty transcript) auto-closes as ok. `mic.test.ts` — `micErrorState(new DOMException("", "NotAllowedError")) === "denied"`, `NotFoundError` → `"unavailable"`.
- [ ] FAIL → implement → PASS; `tsc` clean. Commit `feat(web): the virtual wristband listens all the time and sends speech`.

### Task 5: Location — `web/src/features/pulseira/location.ts`

**Consumes:** Task 1 `API_URL`, `LOCATION_TOKEN`, `PERSON_ID`.
**Produces:** `useLocationSharing(): { state: "off" | "asking" | "on" | "denied" | "unavailable"; lastSentAt?: Date; start(): void; stop(): void; sendNow(): Promise<void> }`; pure `shouldSend(last: { at: number; lat: number; lng: number } | undefined, next: { at: number; lat: number; lng: number }): boolean` (`MIN_INTERVAL_MS = 300_000`, `MIN_DISTANCE_M = 50`, haversine); `toReport(p: GeolocationPosition): { lat; lng; accuracy_m: number; captured_at: string }` (`captured_at = new Date(p.timestamp).toISOString()`); `geoErrorState(e)`: code 1 → `"denied"`, 2/3 or no `navigator.geolocation` → `"unavailable"`.
Rules: `start()` only from a tap; `watchPosition({ enableHighAccuracy: true })`; POST with `Authorization: Bearer ${LOCATION_TOKEN}` only when set (direct `fetch`, not `apiPost`, which carries `DEMO_TOKEN`); `sendNow()` posts the latest watched reading, never waits for a fresh fix, never throws, resolves within 2.5 s; `stop()` clears the watch (the server keeps only the latest point, in memory).

- [ ] **Failing tests:** `shouldSend(undefined, x) === true`; 4 min and 10 m → false; 5 min and 0 m → true; 1 min and 60 m → true; `toReport({ coords: { latitude: -23.56, longitude: -46.65, accuracy: 24.6 }, timestamp: 1764000000000 })` → `{ lat: -23.56, lng: -46.65, accuracy_m: 25, captured_at: "2025-11-24T16:00:00.000Z" }`; `geoErrorState({ code: 1 }) === "denied"`.
- [ ] FAIL → implement → PASS. Commit `feat(web): the wristband phone shares its location after consent`.

### Task 6: Motion fall detector — `motion.ts` (+ replace the `useFallSensor` stub in `feedback.ts:56-63`)

Rule from `docs/03-fall-detection.md:14-20` and `firmware/wristband/detector.h`, labelled `phone-v1` (calibrated separately for a phone in the hand).
**Produces:** `createFallDetector(): { push(s: { t: number; g: number; gyroDps: number | null }): FallOutput | undefined }` with `FallOutput = { kind: "detected"; impact_g: number; trigger: "strong" | "free_fall_impact"; free_fall_ms: number } | { kind: "checked"; mad_g: number; gyro_median_dps: number; calm: boolean }`; `g = |accelerationIncludingGravity| / 9.80665`; `gyroDps = hypot(alpha, beta, gamma)` or `null` (no gyroscope → calm uses `mad_g` only and reports `gyro_median_dps: 0`); strong ≥ 7.5 g; medium ≥ 5.0 g after ≥ 150 ms below **0.6 g** within the previous 600 ms; settle 1000 ms then observe 2000 ms; `calm = mad_g < 0.30 && gyro_median_dps < 250`; 5 s refractory after a detection. `useFallSensor(onOutput): { state: "off" | "on" | "denied" | "unsupported"; enable(): Promise<void> }` — on iOS `enable` calls `DeviceMotionEvent.requestPermission()`; `motionErrorState`.

- [ ] **Failing tests** (60 Hz synthetic traces, 1 g baseline): one 8.0 g sample → `detected` strong, then a calm trace → `checked calm: true` at ≈ t + 3000; 200 ms at 0.3 g then 5.5 g → `free_fall_impact` with `free_fall_ms ≥ 150`; 6.9 g with no free fall → nothing; walking 1 ± 0.8 g at 2 Hz for 10 s → nothing; after impact, MAD 0.4 g → `calm: false`; a second impact within 5 s → nothing.
- [ ] FAIL → implement → PASS. Commit `feat(web): detect a fall with the phone's motion sensor`.

## Wave 2 (one agent, after Waves 0–1 are merged)

### Task 7: Wire `/pulseira`

**Files:** Modify `web/src/routes/pulseira.tsx`, `web/src/features/pulseira/{machine.ts,screens.tsx,chrome.tsx,feedback.ts}`. Create `web/src/features/pulseira/clip.ts`, `clip.test.ts`, `machine.test.ts`, `web/public/pcm-worklet.js`.
**Consumes:** Tasks 1, 3, 4, 5, 6; `connectDashboard` (`web/src/lib/api.ts`).

- [ ] **Machine:** `fall_detected { now; seconds }` (no `COUNTDOWN_SECONDS` constant in the reducer), new `verifying` state between impact and alarm, `fall_dismissed`, `timeout { now }`. Failing tests: `fall → checked calm → possivel_queda with deadline = now + seconds*1000`; `checked calm:false → pronta`; `possivel_queda → im_ok → pronta` (emits `triage_answer ok`); `→ help → ajuda_acionada` (emits `triage_answer help`); `→ timeout → ajuda_acionada` and **emits `fall_confirmed` once**; `fall_detected while analysing → verifying` and segmenting paused once.
- [ ] **Clip:** `web/public/pcm-worklet.js` (plain JS, `audioWorklet.addModule("/pcm-worklet.js")`) posts `Float32Array` blocks at `ctx.sampleRate`; `clip.ts` `downsample(input: Float32Array, fromRate: number, toRate = 16000): Int16Array` (box average, clamp [-1, 1], ×32767). Recording starts at `fall_detected` with `incident_ref` = that event id, lasts 30 000 ms, reuses Task 4's `mic`. Failing tests: 1 s at 48 000 Hz of 0.5 → length 16000, values 16383–16384; same at 44 100 Hz → length 16000; input 2.0 → 32767.
- [ ] **Flow with the API on:** fall (sensor or "Simular queda") → `await location.sendNow()` (≤ 2.5 s) → `fall_detected` (simulated: `impact_g: 8.0, trigger: "strong", free_fall_ms: 0, thresholds_version: "simulated"`, **no `fall_checked`**, straight to the countdown, as `triage_answer`/`fall_confirmed` are accepted in `detected`, `state-machine.ts:189`) → sensor: wait for `checked` → `fall_checked` → countdown from the policy (fetched once on mount) → Estou bem / Preciso de ajuda / timeout → `fall_confirmed`. "Ajuda acionada" shows the real steps from `/ws/dashboard` `incident_updated` where `incident.device_id === DEVICE_ID` (reuse `web/src/features/alerta/escalation.tsx` if it fits); after 10 s without an update: "Pedimos ajuda. Aguardando resposta da família." Hide "Estou bem, foi engano" (Decision 6). `show_message` shows `args.text` for `args.seconds`; `ring` beeps via `useAlertFeedback` (shared AudioContext).
- [ ] **Screens and states** (pt-BR copy, exact): first run — "Este celular vai funcionar como a pulseira do Seu José. Ele vai ouvir o que você fala e perceber se você cair. É uma demonstração: não fale dados pessoais." button "Começar"; location card — "Mostrar onde este celular está no painel da família? Fica só durante a demonstração." buttons "Compartilhar localização" / "Agora não", then "Parar de compartilhar"; mic denied — "O microfone está desligado. Para ligar: Ajustes > Safari > Microfone." (Android: "toque no cadeado ao lado do endereço"); motion denied — "A detecção de queda está desligada. Recarregue a página e toque em Permitir. Você ainda pode usar Simular queda."; offline banner — "Sem conexão. Tentando enviar…"; analysing — "Entendendo o que você disse…"; hidden tab — "Mantenha esta tela aberta."; inside an in-app browser — "Abra este link no Safari ou no Chrome."; "Anotado" shows the real `ack.title`/`ack.subtitle` ("Entendi: … Está certo?") instead of the fixed "Qui 15h" card; `StatusRow` without battery (`chrome.tsx:77`, remove the prop and the demo's fake `person.battery`), label from `onStatus` ("Conectada ao painel" / "Sem conexão"). Footer "Dados sintéticos. Não substitui o 192." in every state.
- [ ] **Wake lock:** `navigator.wakeLock.request("screen")` on "Começar", again on `visibilitychange` → visible (also reconnect and `ctx.resume()`).
- [ ] **No place known:** when the incident has neither phone location nor address, `placeFrom` (`web/src/features/painel/map.ts`) returns "Local não informado" so the Painel/Alerta say it instead of showing nothing (test with exact string).
- [ ] Run all web tests + `tsc` → PASS. Commit `feat(web): the virtual wristband reports falls, answers and the clip to the server`.

### Task 8: Test controls (`/pulseira?dev=1`) — after Task 7 (same route file)

**Files:** Create `web/src/features/pulseira/dev-panel.tsx`; modify `web/src/routes/pulseira.tsx`.
- [ ] Panel: connection state, `DEVICE_ID`, `lastAckedId()`, location state, "Enviar como fala" (text), "Simular queda", "Limpar relatos" → `POST /api/voice/v1/dev/reset { elder_id: PERSON_ID }` with an in-page confirmation (no `confirm()`); a 403 shows "Ferramentas de teste desligadas no servidor". No unit test (UI only); verify in the browser that `/agente` empties.
- [ ] Commit `feat(web): test controls on the virtual wristband`.

## Wave 3: Docs and checks

### Task 9: Docs

- [ ] `docs/11`: new D-rows for Decisions 1–7 and the two flows (Flow B as a Proposal); `docs/23`: replace "Not planned (D8)" for the virtual wristband; `docs/26`: permission states and copy; `docs/15`: the jury phone path; `docs/10`: what the demo stores (latest location in memory; transcripts; clips in `data/clips`, deleted after the evaluation); `docs/28`: Flow B recipe (iPhone Shortcut). Commit `docs: virtual wristband on a phone`.

### Checks (coordinator, Claude in Chrome on the laptop + a real iPhone and Android)

- [ ] New database name in `MONGODB_URI`, Deepgram key, `DEMO_TOKEN` set, `DEV_TOOLS=1` only for this rehearsal; API + web; tunnel.
- [ ] Phone `/pulseira` → "Começar" → speak "O remédio da pressão tá acabando" → recado and task on `/agente` (with `SEED_ADDRESS=0` no pharmacies are expected yet).
- [ ] "Compartilhar localização" → "Simular queda" → no answer → after `triage_wait_s` the Painel shows the alert, "Última localização do celular, há 0 min · Ver no mapa", escalation running; `/alerta/:id` plays the clip.
- [ ] Again with "Estou bem" → incident cancelled; with "Preciso de ajuda" → escalation.
- [ ] Drop on a sofa (sensor path); restart the API, deny location on a fresh origin → alert shows "Local não informado".
- [ ] `?dev=1` → "Limpar relatos" empties `/agente`. Without `VITE_API_URL` the old demo still works.
