# 24. API contract draft

> Status: **[Proposal]**, partly implemented (✅ in code with tests, ⬜ not yet). It maps the API from **two sources of truth**: the **calibrated fall detector (v2)** and the **Paper UI**. Last updated: 2026-11-18.
> Instructions from Eric on 2026-11-18: follow the calibrated detector as it is; **no near-fall, no push-to-talk**; **record 30 s starting at the fall detection** to show in the UI; the iPhone was **only an example**.

## 1. What the detector measures → what the API carries

The firmware (`fall_detector`, `03-fall-detection.md`) already computes everything below. The API simply carries it.

| Firmware value | Event and field | Shown in the UI as |
|---|---|---|
| Impact: `how` = strong or free-fall + impact, `peak_g`, `freefall_ms` | `fall_detected { impact_g, trigger, free_fall_ms, thresholds_version }` | "Queda livre" and "Impacto X g" in *O que a pulseira sentiu* |
| Observation: `mad`, median gyro, `calm` | `fall_checked { mad_g, gyro_median_dps, calm }` | "Imóvel desde então" (calm) or "dismissed" (not calm) |
| Alarm countdown ends without cancel | `fall_confirmed { impact_g }` | Starts the escalation |
| Button A during the alarm | `triage_answer { incident_ref, answer: "ok" }` | "Estou bem" (the alarm stops) |
| Button B during the alarm | `triage_answer { incident_ref, answer: "help" }` | "Preciso de ajuda" (escalates at once) |
| 20 s without an answer | `fall_confirmed` | Starts the escalation |
| Button A held 1.5 s | `sos` | SOS incident |
| Battery | `heartbeat { battery?, wifi_rssi? }` | Battery and "pulseira online" (the virtual wristband sends no battery, D22) |

Notes:

- **Real values replace the UI samples.** The UI sample says "Impacto 3,6 g"; the calibrated detector only triggers at **≥ 7.5 g** (or **≥ 5 g** after free fall). The screens will show the real number (Q15 resolved by D9 in `11-decisions.md`).
- **`impact_g` is the first sample over the threshold, not the true peak.** The firmware starts the check at the first sample that crosses the limit, so the reported value can be lower than the real peak. A small firmware change (keep the maximum over the next ~100 ms) would give the real peak. **[Proposal]**
- **Times**: the server stamps `received_at`; `device_ms` (uptime) gives the distances between events. The phases for *O que a pulseira sentiu* are rebuilt from them: free-fall start ≈ `detected.device_ms − free_fall_ms`, impact = `detected.device_ms`, end of the stillness window = `checked.device_ms`.
- **`id` and `incident_ref`**: the wristband gives each event a unique `id`. The id of the `fall_detected` event is the **incident reference** that the audio clip must carry (`incident_ref`), so the server can attach the clip to the right incident.

## 2. Wristband → server (WebSocket `/ws/device`)

| Message | Fields | Status |
|---|---|---|
| `fall_detected` | `device_id`, `id`, `device_ms`, `impact_g`, `trigger?`, `free_fall_ms?`, `thresholds_version?` | ✅ schema and server; ⬜ firmware does not send yet |
| `fall_checked` | `device_id`, `device_ms`, `mad_g`, `gyro_median_dps`, `calm` | ✅ schema and server; ⬜ firmware |
| `triage_answer` | `device_id`, `id`, `incident_ref`, `answer` (`ok` or `help`) | ✅ schema and server |
| `command_ack` | `device_id`, `id` (the command id) | ✅ schema and server |
| `fall_confirmed`, `fall_cancelled`, `sos` | `device_id`, `id`, `device_ms` (+ `impact_g` for confirmed) | ✅ schema and server; ⬜ firmware |
| `heartbeat` | `device_id`, `battery?`, `wifi_rssi?` | ✅ schema and server; ⬜ firmware |
| `audio_start` / binary frames / `audio_end` | below | ✅ schema, server and tests; ⬜ firmware |

The server answers `{ "type": "ack", "id": ... }` for events that carry an `id`, and `{ "type": "error", ... }` for invalid input without closing the connection.

### Audio clip: 30 s from the detection

**Policy** *[from Eric]*: start recording **when the fall is detected** and keep **30 seconds**, so the alert screen can play it. The 30 s also matches the UI's "sem resposta em 30 s".

```
{ "type":"audio_start", "device_id":"wristband-001", "clip_id":"clp_...", "incident_ref":"<id of fall_detected>",
  "sample_rate":16000, "bits":16, "channels":1, "pre_ms":0, "post_ms":30000 }
<binary frames: raw PCM, 16-bit little-endian, in order>
{ "type":"audio_end", "clip_id":"clp_...", "bytes": 960000 }
```

- **Size**: 16 kHz, 16-bit, mono is 32,000 bytes per second, so **30 s ≈ 960,000 bytes**. At 8 kHz it is 480,000 bytes. *(arithmetic)*
- **How to send**: stream the frames while recording (no large buffer on the wristband), or buffer in RAM. The board spec lists **2 MB PSRAM**, but we have **not checked** that the board package enables it, so streaming is the safer plan. **[Unverified]**
- **Server checks**: one clip per connection at a time; the byte count must match `audio_end.bytes`; **limit 4 MiB** per clip; an unfinished clip is discarded when the connection closes. ✅
- **Playback**: `GET /api/clips/:clipId/audio.wav` returns a WAV file the browser can play; `GET /api/clips/:clipId` returns its length and metadata. ✅
- When a clip arrives, dashboards get `clip_ready { clip_id, device_id, incident_ref, seconds, bytes }`. ✅
- **Storage**: each clip is **saved to disk** in `api/data/clips/` (`<clip_id>.pcm` raw audio and `<clip_id>.json` metadata; the folder is set with `CLIPS_DIR` and is **git-ignored**), so it survives a server restart and the other areas can fetch it. The last 50 are also kept in memory. `clip_id` may contain only letters, digits, `_` and `-` (it becomes a file name). Audio of an elderly person is sensitive: a retention policy and access control are **[Open]** (`10-privacy-lgpd-security.md`).

### What this clip is not: "24/7" listening

**Continuous listening ("24/7") is Mateus's area** (`05-voice-and-listening.md`), not part of the fall clip. Eric's part is only this: **save the 30 seconds that follow the detection**, so the UI and the voice pipeline can fetch them. `pre_ms` stays at 0 (no audio from before the fall).

## 3. Server → wristband (commands) *[✅ `show_message` and `ring` (P6); the rest is not planned]*

Implemented in P6: the server sends `{ "type":"command", "id", "name", "args", "expires_at" }`, valid for 60 s, and the wristband answers `{ "type":"command_ack", "device_id", "id" }`. `ask_triage` was dropped: the wristband asks "Você está bem?" by itself when the alarm starts, so the question does not depend on the network. The table below is the original proposal.

| Command | Fields | Use |
|---|---|---|
| `ring` | `seconds` | Make the wristband beep |
| `show_message` | `text`, `seconds` | Text on the 135 x 240 screen |
| `ask_triage` | `seconds`, `notify_name` | The "Você está bem?" screen with the countdown and the two buttons |
| `record_audio` | `post_ms` | Ask for a clip on demand |
| `set_thresholds` | values, `expires_at` | Only inside fixed safe bounds and always logged (`22-fall-and-incident-plan.md`, P8) |

## 4. Dashboard (WebSocket `/ws/dashboard`)

✅ Today the server forwards every device event, every location and every `clip_ready` as `{ source, received_at, event }`.
⬜ After the incident core (P2) it also sends `incident_updated` with the whole incident.

## 5. REST by screen

| Screen | Endpoint | Status | Owner |
|---|---|---|---|
| (all) | `GET /health` | ✅ | |
| Alert detail: location | `POST`, `GET` and `DELETE /api/persons/:id/location` (the `GET` adds `age_s`; `DELETE` forgets the point, `204`) | ✅ | Eric |
| Alert detail: audio player | `GET /api/clips/:clipId`, `GET /api/clips/:clipId/audio.wav` | ✅ | Eric |
| Panel and alerts | `GET /api/persons/:id/incidents`, `GET /api/incidents/:id` (now with the incident `location`), `POST /api/incidents/:id/resolve`, `POST /api/incidents/:id/false-alarm` | ✅ | Eric |
| Pairing the wristband to a person | `POST /api/devices/pair` | ⬜ | Eric |
| Panel overview and day timeline | `GET /api/persons/:id/overview`, `GET /api/persons/:id/timeline?date=` | ✅ | Eric (incidents) + Mateus (messages) |
| Escalation policy | `GET\|PUT /api/persons/:id/escalation-policy` | ✅ | Eric |
| Caregivers | `GET/POST/PATCH/DELETE /api/persons/:id/members` | ⬜ | Open (Q19) |
| Agent: messages, tasks, insights, conversations, doctor summary | see `20-ui-to-api-map.md` | ⬜ | Mateus |

The location reaches an incident only through `POST /api/persons/:id/location`; the `/ws/phone` path only forwards to dashboards and is not stored.

## 6. How events become an incident *[Proposal]*

| Incoming | Server does |
|---|---|
| `fall_detected` | Opens an incident for the device's person; stores the sensor trace; the event `id` becomes the incident reference |
| `fall_checked` with `calm: false` | Closes it as dismissed (the person was vigorously active) |
| `fall_checked` with `calm: true` | Timeline: "pulseira perguntou 'Você está bem?'"; starts the triage window |
| `clip_ready` | Attaches the clip to the incident whose id matches `incident_ref`; hands it to the speech-to-text step (Mateus) |
| `fall_cancelled` | Closes it as cancelled ("Estou bem") |
| `fall_confirmed` | Starts the escalation (WhatsApp → AI call → SAMU 192 guidance) |
| `sos` | Opens an SOS incident and starts the escalation at once |

Shape of `GET /api/incidents/:id` *[Proposal]*:

```json
{
  "id": "inc_...", "person_id": "seu-jose", "device_id": "wristband-001", "type": "fall",
  "status": "open", "opened_at": "...",
  "sensor_trace": {
    "thresholds_version": "v2", "trigger": "free_fall_impact", "impact_g": 8.9, "free_fall_ms": 168,
    "checked": { "mad_g": 0.009, "gyro_median_dps": 3, "calm": true }
  },
  "triage": { "clip": { "id": "clp_...", "seconds": 30, "url": "/api/clips/clp_.../audio.wav" },
              "transcript": null, "result": null },
  "location": { "address": "Rua das Flores, 120, Centro", "lat": -8.04, "lng": -34.87, "age_s": 120, "source": "phone" },
  "timeline": [ { "at": "...", "kind": "triage_asked" } ]
}
```

`transcript` and `result` come from Mateus's pipeline (`ok`, `needs_help`, `no_response`, `unclear`).

## 7. What exists in code

`shared/src/events.ts` (the draft shapes), `api/src/ws/device.ts`, `api/src/services/clips.ts`, `api/src/routes/clips.ts`, `api/src/routes/location.ts`. **21 automated tests pass** (including a clip that survives a server restart) and the type check passes. **Not tested with the real wristband or an iPhone**: the firmware does not connect to the server yet (`22-fall-and-incident-plan.md`, P1).

## 8. Open questions

- **[Open, Mateus]** Continuous listening ("24/7") is Mateus's area and is **not** part of this clip.
- **[Open]** Audio retention and who may play a clip (Q on privacy).
- **[Open]** Track the real peak in the firmware (see section 1).
- **[Open]** How a wristband is tied to a person (`device_id` → `person_id`): pairing code or a fixed registration for the demo.
- **[Open]** Who builds the incident core, and when the shapes in `shared/` are frozen.
