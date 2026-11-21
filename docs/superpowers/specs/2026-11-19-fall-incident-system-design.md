# Fall and incident system: design

> Status: **draft for Eric's review**, written after a brainstorming session on 2026-11-19. Owner: Eric (`firmware/` and `api/alerts/`).
> Builds on: `docs/03-fall-detection.md` (the calibrated detector v2), `docs/20-ui-to-api-map.md`, `docs/21-accounts-caregivers-incidents.md`, `docs/24-api-contract-draft.md`. Where this spec and an older doc disagree, **this spec wins**, and the older doc is updated to point here.

## 1. Goal

Make the real wristband's fall detection show up as an **incident** in the caregiver dashboard, run an **escalation** until someone responds, and keep the **30 s audio clip** recorded after the fall, exactly as the Paper UI tells the story:

> The wristband senses a possible fall, asks if the person is fine, escalates (WhatsApp, then an AI call, then guidance to call SAMU 192) until a caregiver responds, and a caregiver closes the incident.

Target: a working demo in **1 to 2 weeks**.

## 2. Decisions from the brainstorming

| # | Decision | Reason |
|---|---|---|
| B1 | **Staged wristband flow**: first the current 20 s cancel flow, now **sending events**; later the UI's triage screen. | Lowest risk for the deadline; the triage depends on Mateus's speech work. |
| B2 | **Escalation channels in stages** behind one interface: simulated → real WhatsApp message to team numbers → real call. Eric prefers a real WhatsApp call; its eligibility is a known blocker (section 9.3). | The demo never depends on the last stage. |
| B3 | **Caregivers, person, wristband and the escalation policy come from a seed**; CRUD, invitations and login come later. The model is already abstract (free label, `kind`), not "family only". | Accounts have no owner yet (Q19). |
| B4 | **MongoDB with Mongoose**, behind a `Repository` interface with an **in-memory twin**. | Same path as the Mento repo (D46); the team knows it. Needs a MongoDB instance (local for development, Atlas for the demo). |
| B5 | **Hybrid architecture**: the wristband stays autonomous for the local alarm and sends measured facts; the server assembles the incident and drives the escalation. | Keeps the calibrated detector unchanged, keeps protection when Wi-Fi is down. |
| B6 | **The calibrated detector v2 is the source of truth** (D9). Near-fall and push-to-talk are out (D10). 24/7 listening is Mateus's (Q21). | Eric's instructions. |
| B7 | **30 s of audio from the detection** is saved on the server for the UI and Mateus to fetch (D11). | Eric's instruction. |

## 3. Non-goals (for this spec)

Near-fall detection; push-to-talk; continuous 24/7 listening; caregiver CRUD, invitations and login; the family agent (messages, tasks, insights, conversations); speech-to-text and the AI triage classifier (Mateus); changing the detector thresholds; outdoor location; production hardening (real authentication, retention policy for audio).

## 4. Architecture

```
Wristband firmware (firmware/wristband)                  Server (api/)
┌───────────────────────────────┐   Wi-Fi + WebSocket   ┌───────────────────────────────────────────┐
│ detector v2 (unchanged logic) │ ─── events + clip ──► │ ws/device  ─► alerts/incident (assembler) │
│ local alarm (beeps, A, B)     │                       │                    │ state machine        │
│ net + outbox (queue, resend)  │ ◄──── commands ────── │ alerts/escalation (conductor + adapters)  │
│ clip (30 s, streamed)         │                       │ alerts/commands (per-device queue)        │
└───────────────────────────────┘                       │ db/ (Repository: Mongo + in-memory twin)  │
                                                        └───────────────┬───────────────────────────┘
                                         /ws/dashboard (incident_updated, device_status)
                                         REST /api/... (ack, resolve, reads)   ──►  Robério's web
                                         /api/clips/... (audio)                ──►  web and Mateus
```

New code layout (existing files stay):

```
api/src/
  db/            repository.ts (interface), memory.ts (twin), mongo/ (models + repository), seed.ts
  alerts/
    incident/    state-machine.ts (pure), assembler.ts (service)
    escalation/  policy.ts, conductor.ts, adapters/{types.ts, simulated.ts, whatsapp-message.ts (P7)}
    commands/    command-bus.ts   (arrives with stage 2, plan P6)
  routes/        incidents.ts, status.ts, dev.ts (only when DEV_ENDPOINTS=1)
api/tools/       fake-wristband.ts (scenario player)
firmware/wristband/
  wristband.ino  (setup/loop, from fall_detector.ino)
  detector.h/.cpp   pure detection logic (no M5 calls), host-testable
  net.h/.cpp, outbox.h, clip.h/.cpp
  secrets.example.h   (secrets.h is git-ignored)
  test/             host tests (detector, messages, outbox) and the golden message file
shared/src/      additive changes (section 6)
```

## 5. Data model (MongoDB, Mongoose)

All ids are strings the app creates (for example `person_seu_jose`) except `_id`. Times are `Date` in the **server clock**.

**`people`**: `person_id` (unique), `display_name`, `age?`, `phone?`, `address?`, `rooms?: string[]`.

**`caregivers`**: `caregiver_id` (unique), `name`, `phone`.

**`memberships`** (links a caregiver to a person; the abstraction of "caregiver, not family"): `person_id`, `caregiver_id`, `label` (free text: "filha", "vizinho"), `kind` (`family` | `friend` | `neighbor` | `professional`), `role` (`owner` | `caregiver` | `viewer`), `channels: ("whatsapp_message" | "whatsapp_call" | "phone_call")[]`, `accepts_ai_calls: boolean`, `consented_at?`.

**`devices`**: `device_id` (unique), `person_id`, `token_hash`, `last_seen_at?`, `battery?`, `wifi_rssi?`, `firmware?`, `boot_id?`.

**`device_events`** (audit log and deduplication): `device_id`, `event_id`, `type`, `received_at`, `payload`. **Unique index on (`device_id`, `event_id`)**: inserting a duplicate means "already processed". **Heartbeats are not stored here**: they only update the `devices` document.

**`escalation_policies`**: `person_id` (unique), `triage_wait_s` (default 30), `failure_retry_s` (default 10), `samu_guidance_after_s`, `steps: [{ order, caregiver_id, channel, wait_s }]`.

**`incidents`**:

```
key            string, unique:  `${device_id}:${event_id}` of the fall_detected (or sos) event
person_id, device_id
type           "fall" | "sos"
status         "detected" | "alarm" | "escalating" | "acknowledged" | "resolved" | "dismissed" | "cancelled"
opened_at, updated_at, closed_at?
resolution?    "false_alarm" | "ok_confirmed" | "help_arrived" | "emergency_called"
resolved_by?   caregiver_id,   note?
sensor_trace   { thresholds_version?, trigger?, impact_g?, free_fall_ms?, detected_device_ms?,
                 checked?: { mad_g, gyro_median_dps, calm, checked_device_ms } }
clip?          { clip_id, seconds, received_at }
location?      { source: "phone" | "registered", room?, lat?, lng?, accuracy_m?, captured_at, age_s_at_open }   // P5
repeats        [{ at, impact_g? }]
timeline       [{ at, kind, actor: "device" | "system" | "caregiver", caregiver_id?, text?, data? }]
escalation?    { started_at, next_due_at?, samu_guidance_at?,
                 steps: [{ order, caregiver_id, channel, wait_s,
                           status: "pending"|"sending"|"sent"|"delivered"|"read"|"answered"|"failed"|"skipped",
                           claimed_at?, sent_at?, provider_ref?, detail? }] }
```

Indexes: `key` unique; (`person_id`, `status`); (`escalation.next_due_at`) for escalating incidents.

`timeline.kind` values: `detected`, `checked`, `alarm_started`, `cancelled`, `confirmed`, `sos`, `clip_attached`, `repeat`, `escalation_started`, `step_sent`, `step_delivered`, `step_read`, `step_answered`, `step_failed`, `step_skipped`, `acknowledged`, `samu_guidance`, `resolved`, `note`.

**Seed** (the first version): one person ("Seu José", 78), one wristband (`wristband-001`), three caregivers (Maria, filha; Pedro, filho; Ana, neta) with memberships, and the UI's policy: step 1 Maria `whatsapp_message` wait 120 s; step 2 Pedro `phone_call` wait 120 s; then SAMU guidance.

### Choices made while writing the plans (they refine, and where different replace, the text above)

- **Ids**: incidents (and every `_id`) are string UUIDs created by the app, not Mongo ObjectIds; people, caregivers and devices use their business id as `_id`.
- **Conditional updates** are implemented as **optimistic concurrency**: each incident has a `version`; `replaceIncident(next)` stores only if the stored version equals `next.version` and bumps it, and callers read again and retry. Same guarantee as field-level conditional updates, one mechanism for every change.
- The **Repository** also has `listDevicesByPerson` (for the status route) and `listDueEscalations(now)` (for the conductor).
- The **escalation snapshot** also copies `failure_retry_s` and `samu_guidance_after_s` from the policy. `triage_wait_s` is stored in the policy and used only by stage 2 (P6).
- `ESCALATION_TIME_SCALE` and the development reply route (`DEV_ENDPOINTS=1`) exist for rehearsals; both are off by default.

## 6. Protocol changes (additive, in `shared/`)

Wristband → server, added to every device event: `boot_id` (string, random per boot) and `seq` (integer, per boot). The **event `id` is `<boot_id>-<seq>`**. Later events of the same fall carry **`incident_ref`** = the `id` of the `fall_detected` event (`fall_checked`, `fall_confirmed`, `fall_cancelled`, `triage_answer`). If `incident_ref` is missing the server falls back to the device's latest non-final incident.

New events (stage 2): `triage_answer { answer: "ok" | "help" }`.

Server → wristband commands (JSON text): `{ "type": "command", "id", "name": "ring" | "show_message" | "ask_triage", "args": {...}, "expires_at" }`; the wristband answers `{ "type": "command_ack", "id" }`. Commands **expire after 60 s** and are never queued past that. `set_thresholds` is out of this spec.

Server → dashboard (`/ws/dashboard`): `incident_updated { incident }` (the whole document, with `clip.url`) and `device_status { device_id, online, battery, last_seen_at }`. A device is **online** if seen within 3 minutes (three heartbeats).

## 7. Incident state machine

Pure function `applyDeviceEvent(incident | null, event) → { incident, effects }`, tested as a table.

| Event | From | To | Effects |
|---|---|---|---|
| `fall_detected` | none | `detected` | Create incident (key from the event), store the sensor trace, timeline `detected` |
| `fall_detected` | any non-final | same | Add to `repeats`; no new incident |
| `fall_checked` `calm: false` | `detected` | `dismissed` (final) | Timeline `checked` |
| `fall_checked` `calm: true` | `detected` | `alarm` | Timeline `checked`, `alarm_started` |
| `fall_cancelled` | `detected`, `alarm` | `cancelled` (final) | Timeline `cancelled` |
| `fall_confirmed` | `detected`, `alarm` | `escalating` | Timeline `confirmed`; **start the escalation** |
| `sos` | none | `escalating` | Create an incident of type `sos`; start the escalation |
| `sos` | non-final fall incident | `escalating` | Same incident (no new one): timeline `sos`; start the escalation if it has not started |
| `triage_answer` `ok` (stage 2) | `alarm` | `cancelled` | As cancelled |
| `triage_answer` `help` (stage 2) | `alarm` | `escalating` | As confirmed |
| caregiver `ack` | `escalating` | `acknowledged` | Skip pending steps |
| caregiver `resolve` / `false-alarm` | `escalating`, `acknowledged` | `resolved` (final) | Skip pending steps; set `resolution` |
| any event | a **final** status | unchanged | Stored in `device_events`; timeline `note` only |

Rules:

- **Invalid transitions** (for example resolving an incident that is already `dismissed`) answer **409** over REST and change nothing.
- **Idempotent**: duplicates are caught by the unique (`device_id`, `event_id`) index; status changes use **conditional updates** so a repeated or concurrent call changes nothing twice.
- **Per-connection order**: the outbox resends in `seq` order, so the server assumes ordered delivery per connection. An event for an unknown incident is stored in `device_events` and logged, not turned into an incident.
- **One active incident per person**: a new `fall_detected` while one is non-final becomes a `repeat`.
- **Late `clip_ready`** attaches to the incident whose key matches `incident_ref`, even if it is final.

## 8. Escalation engine

**Starting an escalation** (on `fall_confirmed`, `triage_answer` help or `sos`): copy the person's policy into `escalation.steps` as a **snapshot** (every step `pending`, so later policy edits do not change a running incident), set `started_at`, and set `next_due_at = now` so step 1 runs at once. If the person has no policy, the timeline records `step_failed` with the reason "no policy".

**Conductor**: a loop, every 1 s (configurable), that finds incidents with `status = escalating` and `escalation.next_due_at <= now`, **claims** the next pending step with an atomic conditional update (`pending → sending`), runs the channel adapter, and records the result.

- On **sent**: `status = sent`; if there is a next step, `next_due_at = sent_at + wait_s` of this step. If it was the last step, `samu_guidance_at = sent_at + wait_s + samu_guidance_after_s`, and the timeline gets `samu_guidance` when that time comes.
- On **failure**: `status = failed`, timeline `step_failed`, `next_due_at = now + failure_retry_s` (default 10 s).
- **Consent**: if the membership does not list the channel, or `accepts_ai_calls` is false for a call, the step is `skipped` with the reason in the timeline, and the next step is due immediately.
- **Stop**: `ack`, `resolve` and `false-alarm` mark every `pending` step `skipped`.
- **Restart-safe**: all state is in MongoDB. A step left in `sending` for more than a minute is treated as failed.
- **Time scale for rehearsal**: `ESCALATION_TIME_SCALE` (for example `0.05`) shrinks every wait so the demo can be rehearsed in seconds. Default `1`.
- **No emergency calls**: Nolie only shows the guidance to call SAMU 192. It never calls it.

**Channel adapter interface**:

```ts
interface ChannelAdapter {
  channel: "whatsapp_message" | "whatsapp_call" | "phone_call";
  send(step: Step, ctx: IncidentContext): Promise<{ status: "sent" | "failed"; provider_ref?: string; detail?: string }>;
}
// Later status changes (delivered, read, answered) arrive as applyDelivery(incidentId, order, status).
```

`IncidentContext` has the person, the caregiver, the time, and the location text (last known phone location **with its age**, or the registered place).

| Stage | Adapter | Behaviour |
|---|---|---|
| 1 | `simulated` | Only writes the timeline; never sends anything. A dev endpoint, `POST /api/dev/incidents/:id/simulate-reply` (only with `DEV_ENDPOINTS=1`), makes a caregiver "answer" so the demo is repeatable. |
| 2 (P7) | `whatsapp_message` | WhatsApp Cloud API with an approved template; delivery and read status by webhook. Eric creates the account and token. |
| 3 | `phone_call` / `whatsapp_call` | See section 9.3. Needs Mateus's voice agent. |

## 9. Wristband firmware

### 9.1 Principles

The detector v2 and the local alarm keep their behaviour. The firmware gains a network side that **never blocks sensor reading**.

### 9.2 Modules

| Module | Responsibility |
|---|---|
| `detector` | Pure functions: classify an impact (strong, or free fall + impact), run the 2 s stillness check. **No M5 calls**, so it compiles and runs on the Mac. |
| `net` | Wi-Fi and the WebSocket to `/ws/device`; reconnect with backoff (1 s up to 30 s); ping every 15 to 30 s; sends the device token on connect. |
| `outbox` | In-RAM queue (about 32 events). Each event gets `boot_id`, `seq` and `id`; resends until `ack`; survives Wi-Fi drops, not a reboot. |
| `clip` | At the **impact**, records **30 s at 16 kHz, 16-bit, mono** and streams it in chunks while recording (`audio_start`, binary frames, `audio_end`); `incident_ref` is the `fall_detected` id. No Wi-Fi at that moment means **no clip** (there is nowhere to hold 30 s). |
| `heartbeat` | Every ~60 s: battery and Wi-Fi signal. |
| config | `secrets.h` (git-ignored): Wi-Fi, server host and port, `DEVICE_ID`, `DEVICE_TOKEN`. `secrets.example.h` is committed. |

Detection runs on the default core; `net` and `clip` run in a separate FreeRTOS task, linked by a queue. *[Needs testing on the device.]*

### 9.3 Stages

- **Stage 1 (P3)**: the current flow (20 s cancel with button A, SOS by holding A, simulate with B) now **emits** `fall_detected`, `fall_checked`, `fall_confirmed` or `fall_cancelled`, `sos`, `heartbeat`, plus the clip.
- **Stage 2 (P6)**: after `fall_checked` calm, the screen shows **"Você está bem?"** with a countdown and two buttons (*Estou bem*, *Preciso de ajuda agora*), and sends `triage_answer`. 30 s without an answer counts as no response and becomes `fall_confirmed`. If Mateus's classifier is not ready, the buttons and the timeout decide.
- The UI draws the display in **portrait 135 × 240**; the firmware uses landscape today. Stage 2 switches to portrait. The device cannot use the Onest typeface unless a font is added; the match with the UI will be approximate.

### 9.4 Bench testing

A compile-time option `ENABLE_SERIAL_SIM` adds a serial command `SIM_FALL` that triggers the same path as button B. A script on the Mac sends it over USB and checks that the incident appears on the server.

## 10. API surface (Robério's contract)

| Method and path | Purpose | Auth |
|---|---|---|
| `GET /api/persons/:personId/status` | Wristband online, battery, last seen, active incident id | demo token |
| `GET /api/persons/:personId/incidents?status=open\|all&limit=` | Incident list | demo token |
| `GET /api/incidents/:id` | One incident with the timeline, sensor trace, clip (`clip.url`) and escalation | demo token |
| `POST /api/incidents/:id/ack` `{ caregiver_id }` | A caregiver saw it | demo token |
| `POST /api/incidents/:id/resolve` `{ caregiver_id, resolution, note? }` | Close it | demo token |
| `POST /api/incidents/:id/false-alarm` `{ caregiver_id }` | Close as false alarm | demo token |
| `GET /api/clips/:id`, `GET /api/clips/:id/audio.wav` | Audio (already exists) | none yet |
| `WS /ws/dashboard` | `incident_updated`, `device_status` (plus today's messages) | none yet |

The **demo token** is a shared secret in `DEMO_TOKEN`, sent as `Authorization: Bearer ...`. It is **not real authentication**; the caregiver id in the body is trusted. Real login is a later plan.

Existing endpoints (`/ws/device`, location, clips) keep working. Audio clips and the dashboard WebSocket have **no authentication yet**; both are sensitive and are listed in the risks.

## 11. Testing

| What | How |
|---|---|
| State machine | Table-driven unit tests of `applyDeviceEvent`: every event in every state, duplicates, repeats, final states, unknown incident. |
| Repository | A shared contract suite run against the **in-memory twin** always, and against **MongoDB** when `MONGODB_URI` is set. |
| Conductor | The clock and the tick are injected; "two minutes passed" is a test with no waiting. Covers success, failure, consent skip, ack stopping the chain, restart in the middle. |
| Fake wristband | `api/tools/fake-wristband.ts` plays scenarios over `/ws/device`: confirmed, cancelled, dismissed, SOS, reconnect with duplicates, a clip with a synthetic tone. Used by tests and by Robério and Mateus to build without hardware. |
| Detector regression | **The raw calibration recording was not kept** (it lived in a temporary folder and was lost), so a replay of it is not possible now. Instead the detector is a pure class with **host tests on synthetic scenarios** (strong impact, free fall + medium impact, a 6.9 g tap, a short free fall, the exact threshold edges, vigorous vs gentle movement afterwards, a second impact while checking, monitoring again). A replay of a real session returns as a later task, after a new session is recorded with the recorder sketch (`pulseira-queda/recorder`). |
| Message contract | A **golden file** of the messages the firmware builds (`firmware/wristband/test/golden/events.jsonl`): the firmware's host test checks the builder against it, and an API test feeds the same lines to the server's schemas. |
| Bench | `SIM_FALL` over serial, then check the incident on the server. |

## 12. Work packages

Each becomes its own implementation plan (`docs/superpowers/plans/`).

| # | Package | Size | Tier |
|---|---|---|---|
| **S0** | **Spike**: can the M5StickC Plus2 record from the microphone and sound the buzzer at once, with Wi-Fi on? Result decides whether alarm beeps pause during recording. | S | Must |
| **P1** | Server foundation: Mongoose, `Repository` + in-memory twin, seed, configuration | M | Must |
| **P2** | Incident: state machine, assembler, read endpoints, `incident_updated`, `device_status`, fake wristband, tests | M | Must |
| **P3** | Firmware stage 1: network, outbox, heartbeat, events, `SIM_FALL`, 30 s clip, detector extraction and regression test | L | Must |
| **P4** | Escalation: conductor, simulated adapters, ack, resolve, false alarm, dev reply endpoint | M | Must |
| **P5** | Incident location (phone's last known location with age, or the registered place) and device-to-person link | S | Should |
| **P6** | Stage 2 triage on the wristband and the hook for Mateus's classifier (buttons-only default) | L | Should |
| **P7** | Real WhatsApp message adapter, webhook, consent | M | Should, needs a Meta account |
| P8+ | Real call stage; caregiver CRUD and login; `set_thresholds` with limits; more detection data | | Later |

Order: S0, then P1 and P2 and P3 in parallel (the current server already receives events and clips, so P3 can start before P2 is done), then P4. **Cut line for 1 to 2 weeks: S0 and P1 to P4.** P5 to P7 only if there is time. Handoffs: Robério gets the `incident_updated` shape and the fake wristband after P2; Mateus gets clips with `incident_ref` and a `TriageClassifier` interface (stage 2).

**Server-to-wristband commands** (`ring`, `show_message`, `ask_triage`, the command queue with its 60 s expiry) belong to **P6**, with the triage screen; the first plans do not need them.

P1 to P7 here **replace the P-numbers of `docs/22-fall-and-incident-plan.md`**, which will point to this spec.

## 13. Real WhatsApp call: what the research found (2026-11-19)

Sources are Meta's documentation and partner pages that **disagree on numbers**; verify on Meta's pages before building.

- Business-initiated calling works where the Cloud API works, **except the US, Canada, Egypt, Vietnam and Nigeria**; Brazil is not excluded ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling), [Wabacrm](https://wabacrm.com/whatsapp-business-calling-api)).
- The business needs a daily messaging limit of **at least 2,000 unique recipients** according to Meta (Twilio says the 1K tier) ([Twilio](https://www.twilio.com/en-us/blog/guide-to-whatsapp-business-calling-voice)). **A new or test account is unlikely to have it. This is the main blocker.**
- Each person called must give **explicit permission** (a call-permission template inside an open conversation window); permission is withdrawn automatically after **four unanswered calls** ([Wabacrm](https://wabacrm.com/whatsapp-business-calling-api)).
- Calls travel over **WebRTC or SIP**; bridging to the normal phone network is **not supported** ([Chakra](https://chakrahq.com/article/whatsapp-cloud-api-calling-feature-details), [Nimble Ape](https://nimblea.pe/blog/whatsapp-business-calling-with-sip)). An AI voice agent must therefore speak WebRTC or SIP.
- A verified business account and a payment method are required; calls are billed in 6-second pulses by country ([Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/pricing)).
- Not found: the steps for a test number and the per-minute price. Not verified: a report that a business account registered outside Brazil cannot message Brazilian numbers.

Consequence: stage 3 stays behind the adapter interface, and **the demo does not depend on it**.

## 14. Risks

| Risk | Mitigation |
|---|---|
| Microphone and buzzer may not work together (S0) | Spike first; fallback: pause the beeps while recording |
| CPU, Wi-Fi and battery load during a clip (200 mAh, not measured) | Measure in S0 and P3; the clip is sent only after a fall |
| The detector's calibration rests on one person and four falls | The regression test protects what exists; more data is a later package |
| Audio and the dashboard WebSocket have no authentication | Demo only, team voices only; real access control before any real use (`docs/10-privacy-lgpd-security.md`) |
| MongoDB not available when needed | The in-memory twin keeps development and tests going |
| Real channels need accounts the team has not created | Stage 1 simulated covers the demo |
| Fall detected while the escalation is already running | Becomes a `repeat`, no second chain |

## 15. Open questions

- **Failure retry**: 10 s before moving to the next step after a failed send is a proposal.
- **Repeat window**: a new fall counts as a repeat only while the incident is non-final; whether a time limit is also needed is open.
- **Who may resolve** an incident (any caregiver, or only the owner) is not decided; the first version trusts the `caregiver_id` in the request.
- **Audio retention** and who may play a clip.
- **Where the MongoDB lives** for the demo (Atlas or a laptop).
- **Mateus's side**: the `TriageClassifier` interface (input: the clip; output: `ok`, `needs_help`, `no_response`, `unclear`) must be agreed with him before P6.

## 16. Acceptance (for the Must tier)

1. The server starts with the seed and a MongoDB (or the in-memory twin).
2. The **real wristband** (or the fake one) sends a fall; an incident appears on `/ws/dashboard` and in `GET /api/incidents/:id` with the sensor trace.
3. With no cancel, the escalation runs: step 1 at the confirmation, step 2 after the configured wait, then the SAMU guidance, all in the timeline. With `ESCALATION_TIME_SCALE` small this takes seconds.
4. `resolve` or `false-alarm` stops the remaining steps.
5. The 30 s clip is attached to the incident and plays from `clip.url`.
6. Restarting the server in the middle of an escalation continues it.
7. The detector host tests pass (strong and medium impacts detected, taps and short free falls ignored, the calm check tolerant of gentle movement), and the golden messages are accepted by the server.
