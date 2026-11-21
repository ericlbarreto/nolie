# 22. Fall detection and incident plan (Eric)

> Status: **[Proposal]**: a task plan for Eric's area, built from the Paper UI (`20-ui-to-api-map.md`), the data model (`21-accounts-caregivers-incidents.md`) and what already exists. Last updated: 2026-11-18.
> **Superseded in part (2026-11-19):** the brainstorming spec [`superpowers/specs/2026-11-19-fall-incident-system-design.md`](superpowers/specs/2026-11-19-fall-incident-system-design.md) defines the work packages **S0 and P1 to P7**, which **replace the P-numbers below**. Keep this document for background.
> Area: `firmware/` and `api/alerts/`. Sizes are relative (S small, M medium, L large); **no time estimates**, because the hackathon dates are still open (Q1).

## Where we are

| Done | Status |
|---|---|
| Fall detector v2 on the wristband (impact + free fall + stillness), calibrated on one recording | ✅ `03-fall-detection.md` |
| Local alarm, 20 s cancel, SOS (hold A), simulate (B) | ✅ on the device |
| API skeleton: `/ws/device`, `/ws/dashboard`, `/ws/phone`, in-memory bus, draft contracts | ✅ `19-api-design.md` |
| Wristband sends nothing to the server yet | ⬜ |

## The key idea: an **incident**

Today a fall is a single event. The UI treats it as an **incident** with a life of its own: it is opened when a fall is sensed, collects a timeline (triage, notifications, acknowledgements) and is closed by a person. Everything in Eric's area serves that object (`21-accounts-caregivers-incidents.md`).

## What changes in the wristband flow

| Today | The UI expects |
|---|---|
| Fall → alarm → 20 s countdown → "alert sent" (screen only) | Fall → **"Você está bem?"** on screen with a countdown → buttons *Estou bem* / *Preciso de ajuda agora* → **30 s audio from the detection** → server triage → escalation |
| Cancel with button A | *Estou bem* (a button, or by voice through triage) |
| Nothing is sent | Events over Wi-Fi to the server |

The wristband **cannot speak** (passive buzzer), so the question is **text on the screen plus beeps** (`02-wristband-hardware.md`).

## Work packages, in order

Do **Must** before anything else (`01-scope.md`). Each package says what "done" means.

### P1. Wristband connects and reports (Must, M)

- Wi-Fi connection from `secrets.h` (git-ignored); a WebSocket client to `/ws/device`.
- Events with a unique `id` and `device_ms`; **resend until the server acks**; a **queue** while offline.
- `heartbeat` every few minutes (`battery`, `wifi_rssi`).
- Reconnect with backoff.
- **Done when:** a fall (or the simulate button) on the real wristband appears in a dashboard test client within a few seconds, and a second identical event is not counted twice after a reconnect.

### P2. Incident core on the server (Must, M)

- Incident store (in memory first) and state machine (`21-...`): open → acknowledged → resolved / false_alarm / cancelled.
- Timeline entries for every step.
- **Sensor trace**: the wristband sends the phases (free fall duration, impact g, stillness numbers) with `fall_detected`, to fill "O que a pulseira sentiu" with **real** values.
- REST: `GET /api/persons/:id/incidents`, `GET /api/incidents/:id`, `POST /api/incidents/:id/resolve`, `POST /api/incidents/:id/false-alarm`.
- Live: `incident_updated` on `/ws/dashboard`.
- **Done when:** Robério's screen, fed only by these messages, shows an active alert and its timeline; resolving it clears it.

### P3. Triage flow (Must for the UI story, L)

- Firmware: after the trigger show *Você está bem?*, the countdown, the two buttons; **record 30 s starting at the detection** (D11) and send the clip (binary frames, `19-api-design.md`); handle *Estou bem* and *Preciso de ajuda agora*.
- Server: receive the clip, hand it to **Mateus's** speech-to-text and classifier, store the `Triage` result (`ok`, `needs_help`, `no_response`, `unclear`), continue or stop the incident.
- **Fallback if speech triage is not ready:** use the **buttons only** and a timeout (no answer in 30 s = no response). This keeps the flow demonstrable.
- **Done when:** a fall, then "estou bem" ends the incident without notifying anyone; no answer starts the escalation.

### P4. Escalation engine (Must for the demo, M)

- Reads the policy (`21-...`): WhatsApp to the first caregiver → wait → AI call to the next → SAMU 192 guidance.
- **Channel adapters behind an interface**: `dashboard`, `whatsapp`, `call`. First version: **simulated adapters** that only write timeline entries, so the flow runs without any provider account.
- An acknowledgement stops the chain.
- Real WhatsApp and phone-call providers need **accounts, cost and contact consent**: not set up until the team decides (Q3).
- **Done when:** with simulated adapters, the dashboard timeline shows "WhatsApp para a Maria → sem resposta → ligando para o Pedro → orientar SAMU", with the timers from the policy, and an acknowledgement stops it.

### P5. Location snapshot (Should, S to M)

- On a fall, take the **last known location** (from the phone connection, `23-phone-connection.md`) and the **registered room**, and attach them to the incident with their **age** and `source`.
- Room names for the UI come from the person's registration at first; Wi-Fi room detection comes later (`08-location.md`).
- **Done when:** the incident shows a room and, if a phone is connected, coordinates with a timestamp.

### P6. Phone location quick win (Should, S)

*(Update 2026-11-21: the virtual wristband is planned for the jury, D12.)* The team uses the **real wristband**; the virtual wristband in a phone browser is **not planned** (D8). For location, the quick win is an **iPhone Shortcut** that posts the current location over HTTP (`23-phone-connection.md`).

- ✅ **Server side exists**: `POST /api/persons/:personId/location` and `GET` (with the age), an optional `LOCATION_TOKEN`, and a push to the dashboard; covered by automated tests and by real HTTP calls.
- ⬜ **To do:** build and **test the Shortcut on a real iPhone** (the steps are untested); decide how the phone reaches the server (same Wi-Fi, or a tunnel with HTTPS); decide the freshness threshold.
- ⬜ **Pairing the real wristband to a person** (a code shown on its screen or entered in the dashboard) so the server knows whose location to use.
- **Done when:** running the Shortcut on the iPhone makes the dashboard show a location with its age, and a fall opened afterwards carries it. If it takes too long, use the registered place (option R).

### P7. Near-fall events: **dropped** (D10)

Eric dropped near-fall detection on 2026-11-18. The UI shows "quase-queda" but it is **not planned**. The detector stays as calibrated (v2, D9).

### P8. Remote sensitivity (Nice, S, **with guardrails**)

- The UI shows the agent making fall detection "more sensitive today". Implement `set_thresholds` as a command, but:
  - only inside **fixed safe bounds** that Eric defines from the recordings;
  - every change is **logged** with who or what asked, the old and the new value, and when;
  - the change **expires** or is reversible by a caregiver;
  - an AI may *propose*, and a caregiver *approves* until the team decides otherwise *[Proposal]*.
- Reason: lowering the thresholds raises false alarms; raising them risks missed falls (`03-fall-detection.md`).

### P9. Better detection data (continuous, M)

- More recording sessions, several people, falls in different directions, **with the device strapped on the wrist**, and long logs of everyday movement.
- Re-tune and re-check on **separate** data (`03-fall-detection.md`, next steps).
- Optionally log, with consent, the sensor trace of every real alarm to improve the thresholds.

### P10. Demo readiness (Must, S)

- The **simulate fall** button works on the wristband (B) and on the dashboard.
- An end-to-end script that fires the full chain in order, for rehearsal (`15-demo-runbook.md`).
- A wristband spare and a fully charged battery.

## Order of work

```
P1 → P2 → (P3 buttons-only) → P4 → P10     ← the demo's spine
        then P3 with audio, P5, P6
        then P7, P8, P9 as time allows
```

## What Eric needs from the others

| From | What | For |
|---|---|---|
| **Robério** | The exact fields each screen needs (`20-ui-to-api-map.md`), and a test client or screen | P2, P4 |
| **Mateus** | Speech-to-text and a triage classifier that returns `ok / needs_help / no_response / unclear`, and a WhatsApp/call adapter or a spec for it | P3, P4 |
| **Team** | Decisions on Q3 (providers), Q15 to Q19 in `11-decisions.md` | P3, P4, P8 |

## Contracts to propose to `shared/` (after the team agrees)

`incident` and `incident_event` shapes; `sensor_trace`; commands `ask_triage`, `show_help_status`, `set_thresholds`. The detector events (`fall_detected`, `fall_checked`...) and the audio clip messages are **already in `shared/` as drafts** (`24-api-contract-draft.md`).

## Risks

- **Detection quality is the weakest link**: one person, four falls (`03-fall-detection.md`). Plan P9 early.
- **Battery**: Wi-Fi, a 15 s recording and the screen on drain 200 mAh quickly *(not measured)*.
- **Providers** (WhatsApp, calls) can take time and cost; the simulated adapters keep the demo alive.
- **Hardware only on Wi-Fi 2.4 GHz** and the venue network (`15-demo-runbook.md`).
- **Safety-relevant AI**: P8 must not be built without the guardrails above.
- **Not a medical device** (`10-privacy-lgpd-security.md`); the screens say "Dados sintéticos. Não substitui o 192."
