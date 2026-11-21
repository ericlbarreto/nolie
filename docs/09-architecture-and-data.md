# 09. Architecture and data

> Status: **[Verified]** against the code on `main` at commit `7dbe22a` (2026-11-19) for what is built; **[Proposal]** or **[Open]** where marked. Last updated: 2026-11-21.
> This is the technical overview: what runs where, how the parts talk, what is built and what is missing. Detail lives in the documents linked from each section.

## Components

```
 Inputs                               Server (api/, Fastify)                       Outputs
 ┌──────────────────────────┐        ┌──────────────────────────────────┐
 │ Real wristband           │  WS    │ /ws/device   events + audio      │  WS   ┌──────────────────────┐
 │ M5StickC Plus2 firmware  │ ─────► │ incident state machine           │ ────► │ web/ (Vite + React)  │
 │ detector v2, outbox,     │ ◄───── │ escalation conductor             │ /ws/  │ dashboard, agent,    │
 │ 30 s clip, heartbeat     │ cmds   │ repository (memory | MongoDB)    │ dash- │ virtual wristband    │
 └──────────────────────────┘        │ clip store (WAV on disk)         │ board └──────────────────────┘
 ┌──────────────────────────┐        │                                  │
 │ Virtual wristband        │ [Prop.]│ REST /api/*                      │ ────► WhatsApp / phone call
 │ web/ page on the juror's │ ─────► │                                  │       (simulated today)
 │ phone (D12)              │        │ voice/ (Mateus) [not built]      │
 └──────────────────────────┘        └──────────────────────────────────┘
 ┌──────────────────────────┐  HTTP
 │ Phone location           │ ─────► POST /api/persons/:id/location
 │ (iPhone Shortcut, P9)    │
 └──────────────────────────┘
```

- **Hybrid** (design spec B5): the wristband stays autonomous for the local alarm and sends **measured facts**; the server assembles the **incident** and drives the **escalation**.
- The **virtual wristband** (D12) is a route of `web/` running on the juror's phone. *[Proposal]* it connects as a device on `/ws/device` (a `kind` field on `Device` is proposed in `21-accounts-caregivers-incidents.md`, not built), so the server treats a phone fall like a wristband fall.

## Stack

| Part | Choice | Status |
|---|---|---|
| Language | TypeScript, Node 22 or newer, pnpm workspace (`api`, `shared`; `web` joins when created) | **[Verified]** |
| Server | **Fastify 5** + `@fastify/websocket` + `@fastify/cors` | **[Verified]** |
| Contracts | **Zod 4** in `shared/` (`@nolie/shared`), used by the server and the web app | **[Verified]**, shapes are drafts |
| Database | **MongoDB with Mongoose** behind a `Repository` interface; an **in-memory twin** when `MONGODB_URI` is unset | **[Verified]** (design spec B4) |
| Tests | Vitest; MongoDB tests with `mongodb-memory-server` (`MONGO_MEMORY=1`) | **[Verified]**, 184 tests |
| Firmware | Arduino C++ (Arduino CLI) with host tests for the detector, outbox and protocol | **[Verified]** |
| Front end | **Vite + React + React Router + TanStack Query + Tailwind** (D15) | Not started (`26-features-and-frontend.md`) |
| Hosting | **[Open]** (Q6). Needs long-lived WebSocket connections and HTTPS for the virtual wristband |

## Connections

| Endpoint | Client | Carries | Auth today |
|---|---|---|---|
| `WS /ws/device` | Wristband | Up: events (JSON) and audio (binary PCM). Down: `ack`, commands | **None** (the device sends a token; checking it is an open item) |
| `WS /ws/dashboard` | `web/` | Down: `LiveMessage` (`incident_updated`, `device_status`, device events, `clip_ready`, phone location) | None |
| `WS /ws/phone` | Phone | Up: location | None |
| `GET /health` | Anyone | Liveness | None |
| `/api/*` REST | `web/`, tools | Reads and caregiver actions (below) | `Bearer DEMO_TOKEN` when set |

Protocol (envelope, `ack` and resend, binary audio frames): `19-api-design.md` and `24-api-contract-draft.md`.

## Data flow of a fall

1. The wristband detects an impact (`fall_detected`, with the sensor trace) and starts recording **30 s** of audio (`audio_start`, binary frames, `audio_end`).
2. After the 2 s stillness check: `fall_checked` (calm or not). If calm, the local alarm starts with the cancel window.
3. `fall_cancelled` closes the incident; `fall_confirmed` (nobody cancelled) or `sos` moves it to **escalating**.
4. The **conductor** tells one caregiver at a time following the escalation policy (WhatsApp, then a call), waits, moves on until someone acts, then shows the **SAMU 192 guidance** (information only).
5. A caregiver acts from the dashboard: `ack`, `resolve` or `false-alarm`. Every change is stored with a timeline entry and published as `incident_updated`.

State machine and timings: `docs/superpowers/specs/2026-11-19-fall-incident-system-design.md`, sections 7 and 8.

## Data model

Defined in `api/src/db/types.ts`; the view the web app receives is in `shared/src/incident.ts`.

| Entity | What it is |
|---|---|
| `Person` | The elderly person being looked after (Seu José in the demo) |
| `Caregiver` + `Membership` | Someone who looks after a person, with a free label ("filha") and a `kind` (`family`, `friend`, `neighbor`, `professional`). Not "family only" (P8) |
| `Device` | A wristband linked to a person, with battery and last seen |
| `EscalationPolicy` | The ordered steps: who, which channel, how long to wait |
| `Incident` | A fall or SOS: status, timeline, sensor trace, clip, location, escalation steps, resolution |

Demo data (person, caregivers Maria, Pedro and Ana, policy, device) is loaded at startup and by `pnpm --filter @nolie/api seed`. Accounts and login do not exist yet (Q19). More: `21-accounts-caregivers-incidents.md`.

## REST endpoints that exist

- `GET /api/persons/:personId/status`: wristband online, battery, last seen, active incident
- `GET /api/persons/:personId/incidents?status=open|all&limit=`
- `GET /api/incidents/:id`: timeline, sensor trace, clip, escalation
- `POST /api/incidents/:id/ack`, `/resolve`, `/false-alarm`
- `GET /api/clips/:clipId`, `GET /api/clips/:clipId/audio.wav`
- `POST` and `GET /api/persons/:personId/location`
- `POST /api/dev/incidents/:id/simulate-reply` (only with `DEV_ENDPOINTS=1`)

How to run, environment variables, the fake wristband and the escalation demo: [`api/README.md`](../api/README.md).

## What the front end needs that is not built

| Need | Screen | Owner |
|---|---|---|
| Messages ("recados"), tasks, insights, practical help, week summary | Painel, Agente | Mateus (voice and agent), shapes in `shared/` |
| Agent conversations (list, send, delete, streamed answers) | Agente | Mateus |
| Speech to text and AI triage classification of the 30 s clip | Detalhe do alerta | Mateus |
| Virtual wristband as a device on the server (D12) | Pulseira | Eric (device side) + Robério |
| Demo session per juror and the juror's phone number as caregiver | Entrada | **[Open]** |
| Scenario triggers for the jury ("queda sem resposta", "falso alarme") | Painel | Eric, from the fake wristband scenarios |
| Real WhatsApp and call channels (today simulated) | — | Eric (P7), Q3 / Q17 |
| Authentication on the WebSockets and real accounts | All | **[Open]** (Q19) |

Until these exist, `web/` uses fixtures with the agreed shapes (`26-features-and-frontend.md`).

## Time

The wristband sends its uptime (`device_ms`); **the server stamps events with its own clock**.

## Networking notes

- The ESP32 needs a **2.4 GHz** network.
- The virtual wristband needs **HTTPS** for the motion sensor and the microphone.
- A host must support long-lived WebSocket connections; a purely serverless host may not *[Unverified for any specific host]*.
- For a stage demo the server can run on a laptop on the same network as the wristband (P2, `15-demo-runbook.md`).
- CORS allows `WEB_ORIGIN` only (default `http://localhost:3000`; Vite uses `5173`).

## Security

- Secrets (`secrets.h`, `.env`) are git-ignored, **never committed**.
- `DEMO_TOKEN` and `LOCATION_TOKEN` are demo-grade shared secrets, not authentication.
- **Open:** check the device token on `/ws/device` before a demo on a shared network; authenticate `/ws/dashboard` (`docs/superpowers/plans/EXECUTION-NOTES.md`).
- Privacy and LGPD: `10-privacy-lgpd-security.md`.

## Open

- **[Open]** Hosting (Q6).
- **[Open]** Continuous listening on the real wristband (D13, Q21).
- **[Open]** Over-the-air firmware updates (nice to have).
