# 19. API design

> Status: **[Proposal]** for the team to confirm. A small skeleton exists (see the last section). Last updated: 2026-11-18.

## What the team asked for

- **WebSocket first**, so the wristband, the dashboard and the phone all talk to the server in real time.
- The ability to carry **audio 24/7** from the wristband *(the listening mode is still open: `05-voice-and-listening.md`, Q2)*.
- Use the **phone to provide location** (the wristband has no GPS).
- Easy to integrate for three people working in parallel.

## Framework choice

| Option | Strengths | Weaknesses | Verdict |
|---|---|---|---|
| **Fastify** (Node, TypeScript) | Small and fast; WebSocket plugin built on the `ws` library; handles text and **binary** frames; plugin system; Zod works well for validation; the same choice as the Mento reference repo, so the team already knows it | Fewer enforced conventions than Nest | **Recommended** |
| **NestJS** | Strong structure (modules, injection, guards); WebSocket "gateways" with a `ws` adapter; can run on Fastify | More boilerplate and decorators; slower first hours | Pick it **only if the team already knows Nest** |
| **Express + `ws`** | Most familiar | No built-in validation or types; WebSocket and HTTP are wired by hand | Acceptable fallback |
| **Hono** | Tiny, great streaming | Smaller Node ecosystem for WebSocket and uploads | Fine, but less of what we need |

Performance claims (for example "Fastify is faster than Express") are commonly reported but **not verified by us**. The recommendation is based on fit and familiarity, not on benchmarks.

## Connections

Three WebSocket endpoints, one per kind of client, plus plain HTTP for everything that is not real time.

| Endpoint | Client | Carries | Auth *[Proposal]* |
|---|---|---|---|
| `GET /ws/device` | Wristband | Up: events (JSON), audio (binary). Down: commands | Per-wristband token at connection time |
| `GET /ws/dashboard` | Family web app | Down: live alerts, status, records. Up: acknowledgements, commands | Logged-in user (session or token) |
| `GET /ws/phone` | The phone (app or page) | Up: location, optional audio relay. Down: "send location now" | Logged-in user plus device pairing |
| `GET /health` | Anyone | Liveness | None |
| `/api/*` (REST) | Dashboard | Persons, devices, contacts, alerts history, health records, reports | Logged-in user |

REST covers create / read / update / delete and reports; **anything that must arrive immediately goes over WebSocket**.

## Message protocol *[Proposal]*

**Text frames** carry JSON with a common envelope; **binary frames** carry audio.

```json
{ "type": "fall_confirmed", "id": "evt_01H...", "device_id": "wristband-001",
  "device_ms": 1234567, "impact_g": 8.9 }
```

- `type`: what it is. `id`: unique, so the server can ignore a **duplicate** after a reconnect. `device_ms`: the wristband's uptime (the **server stamps the real time** on arrival, `09-architecture-and-data.md`).
- The server replies with `{ "type": "ack", "id": "evt_..." }` for important events; the wristband resends until it gets an ack.
- Errors: `{ "type": "error", "message": "..." }`. An invalid message must **never** crash the connection.

**Audio** *(only if a streaming mode is chosen)*: a control message `audio_start { codec, sample_rate }`, then binary frames (a small header with a stream id and sequence number, followed by the samples), then `audio_stop`. The exact frame layout is **[Open]** and goes in `shared/` when agreed.

**Server to wristband commands:** `ring`, `show_message`, `scan_wifi`, `record_audio { seconds }`, `set_thresholds`.

## Main flows

**Fall**
```
wristband: fall_detected → (20 s to cancel) → fall_confirmed ─► server
server: store event → publish to dashboards → notify family → (optional) phone call
        → command wristband: record_audio, ask the phone: request_location
```

**Location from the phone**
```
phone: location { lat, lng, accuracy_m, captured_at } ─► server (kept as "last known")
on a fall: server asks the phone "request_location"; if no answer in a few seconds,
use the last known location and show **how old it is**
```

**Audio**
```
wristband ─ binary frames ─► server ─► voice activity detection ─► streaming speech-to-text
          ─► extracted facts (pain, medication, symptoms, calls for help) ─► dashboard
```

## Audio 24/7: what it takes

- **Volume**: 16 kHz, 16-bit, mono is about 32 KB/s, so about **115 MB per hour per wristband**. One server handles many streams (100 streams ≈ 3.2 MB/s) *[arithmetic, not a load test]*.
- **The wristband is the bottleneck**: 200 mAh battery with Wi-Fi and the microphone always on lasts about 1 to 2 hours *(estimate, not measured)*. Compression on the ESP32 might help but was **not checked** *[Unverified]*.
- **Server side**: do **not buffer without limit**; drop or reject frames when a client is slow. Detect speech first (voice activity detection) and only send **speech segments** to the speech-to-text service; store **text**, not raw audio (`10-privacy-lgpd-security.md`).
- **Recommended phasing** *[Proposal]*: (1) a clip after a fall or SOS (`record_audio`); (2) detection on the device with upload on trigger; (3) continuous streaming only after the battery, privacy and consent questions are answered. The API is designed so that step 3 needs **no redesign**, only turning it on.

## Phone and location: what is possible

- A **web page** can read the location with the browser's Geolocation API, but only on **HTTPS**, with the user's permission, and **while the page is open**. A web page on iOS generally cannot keep tracking in the background *[Unverified for every iOS version]*.
- Continuous or background location, and **Bluetooth** between the wristband and the phone, need a **native app** (Web Bluetooth is not available in iOS Safari, as far as we know *[Unverified: check before relying on it]*).
- So the plan is: the phone, when connected, sends its location over `/ws/phone`; the server keeps the last known one; the alert shows it **with its age**.
- Location is personal data: consent and an off switch are required (`10-privacy-lgpd-security.md`).

## Internal structure *[Proposal]*

```
api/src/
  app.ts            builds the server (also used by tests)
  server.ts         starts it
  config.ts         environment variables, parsed with Zod
  ws/               device.ts, dashboard.ts, phone.ts   (thin: validate, then call a service)
  services/bus.ts   in-memory event bus (publish / subscribe)
  alerts/           Eric: alert lifecycle, escalation
  voice/            Mateus: audio, speech to text, extraction
  routes/           REST (persons, contacts, ...)
```

- **Thin handlers**: parse with Zod from `shared/`, call a function, respond. No business logic in the socket code.
- **One in-memory bus** for the hackathon; a cross-instance pub/sub (for example Redis) is the swap if more than one server instance is ever needed. A WebSocket connection is tied to the instance that holds it, so scaling out needs that pub/sub.
- A `Repository` interface for storage, with an in-memory version first. The database is **[Open]** (Q6).

## Reliability

- Dedupe by event `id`; the wristband **queues** events while offline and sends them on reconnect (`09-architecture-and-data.md`).
- Protocol-level ping/pong **plus** the application `heartbeat`: no heartbeat for N minutes means the dashboard shows **"offline"**.
- Reconnect with backoff on the wristband and the dashboard.

## Security *[Proposal]*

- **`wss://` only** outside local development. Limit message size (`maxPayload`), rate-limit per client, and check the `Origin` for the dashboard.
- A secret token per wristband, kept in the git-ignored `secrets.h`; never in the repository.
- Validate **every** incoming message with Zod before using it.

## Deployment

- A WebSocket connection is **long-lived**, so a purely serverless host may not fit *[Unverified for any specific provider]*. For the demo, run the server on a laptop on the same network (`15-demo-runbook.md`); later, a container or VM host.
- Reverse proxies and load balancers can cut idle connections: keep the ping interval short *(about 15 to 30 s)*.
- Browser camera and microphone, and phone geolocation, need **HTTPS**.

## Testing

Vitest with a real `ws` client: a fake wristband sends a fall, a fake dashboard receives it. This already exists in the skeleton.

## What is installed now

- A pnpm workspace with `api/` (`@nolie/api`) and `shared/` (`@nolie/shared`).
- `api/`: Fastify 5, `@fastify/websocket`, `@fastify/cors`, Zod, plus TypeScript, `tsx`, Vitest and the `ws` client for tests.
- A **minimal skeleton**: `GET /health`, `GET /ws/device`, `GET /ws/dashboard`, `GET /ws/phone`, an in-memory bus, and tests (device fall → dashboard). The shapes in `shared/` are **drafts** matching `09-architecture-and-data.md`.
- **Location over plain HTTP** (so an iPhone Shortcut can send it without an app): `POST`, `GET` and `DELETE /api/persons/:personId/location` (the `DELETE` is the "Parar de compartilhar" of `/pulseira`), with an optional demo secret (`LOCATION_TOKEN`) and a push to dashboards (`23-phone-connection.md`). Tested automatically and with real HTTP calls; not with an iPhone.
- **Audio clips**: the device sends `audio_start`, binary PCM frames and `audio_end` over `/ws/device`; the server saves the clip to disk (`data/clips`, git-ignored), pushes `clip_ready` to dashboards and serves `GET /api/clips/:clipId/audio.wav` (and metadata at `/api/clips/:clipId`). Details in `24-api-contract-draft.md`.
- **Active listening** (2026-11-22): the voice pipeline (speech to text, extraction, agent, actions, worker) is built as a module inside this API: `api/src/voice`, routes under `/api/voice` and `/api/persons/:id/(messages|tasks|insights|members)`, live message `voice_updated`. See `27-active-listening-api.md`.
- **Not built**: real auth (a shared demo token only).

## Open

- **[Open]** Fastify or NestJS (Q12 in `11-decisions.md`).
- **[Open]** Audio listening mode and the audio frame format (Q2).
- **[Open]** Phone as a native app or a web page; whether Bluetooth between wristband and phone is wanted.
- **[Open]** Database and hosting (Q6); dashboard login (Q7).
- **[Open]** Per-wristband token handling and provisioning.
