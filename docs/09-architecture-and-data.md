# 09. Architecture and data

> Status: **[Proposal]**. Only the wristband side exists. Last updated: 2026-11-18.

## Components

```
 Wristband (M5StickC Plus2)         Server (api/)                       Clients
 ┌─────────────────────┐  Wi-Fi   ┌───────────────────────────┐
 │ motion sensor       │ ───────► │ alerts/  fall + alarms    │ ───► Family dashboard (web/)
 │ fall detector       │ events   │ voice/   audio, speech,   │ ───► Messages / phone call
 │ buzzer, buttons     │ ◄─────── │          insights         │
 │ microphone (planned)│ commands │ database                  │
 └─────────────────────┘          └───────────────────────────┘
```

- **Wristband → server**: events over Wi-Fi.
- **Server → wristband**: commands (for example "ring now", "show this message", "scan Wi-Fi now"), which is why a **WebSocket** (two-way connection) is useful.
- **Server → clients**: live updates to the dashboard (WebSocket or server-sent events) and outbound notifications.

## Stack *[Proposal: mirrors the Mento reference repo; confirm]*

TypeScript, **Next.js** for `web/` (front end only), **Fastify** for `api/` (real time, WebSocket), **Zod** schemas in `shared/` used by both sides. Database: **[Open]** (the Mento repo used MongoDB).

## Wristband events *[Proposal]*

| Event | When | Example fields |
|---|---|---|
| `fall_detected` | impact and still | `device_id`, `timestamp`, `impact_g` |
| `fall_confirmed` | nobody cancelled in 20 s | same |
| `fall_cancelled` | the person pressed "I'm fine" | `device_id`, `timestamp` |
| `sos` | button held 1.5 s | `device_id`, `timestamp` |
| `heartbeat` | every few minutes | `device_id`, `battery`, `wifi_rssi` |
| `wifi_scan` *(location)* | on a fall or on command | list of `{ssid or bssid, rssi}` |
| `audio_clip` *(voice)* | after a fall or SOS | audio, `duration` |

Example:

```json
{
  "device_id": "wristband-001",
  "type": "fall_confirmed",
  "timestamp": "2026-11-18T14:32:10Z",
  "battery": 78,
  "impact_g": 8.9
}
```

The **heartbeat** matters: if a wristband stops reporting, the dashboard shows "no signal" (flat battery or Wi-Fi down) so the family knows protection is off.

## Server commands *[Proposal]*

`ring`, `show_message { text }`, `scan_wifi`, `set_thresholds { ... }`.

## Time

The wristband has a clock but no guaranteed accuracy; **the server stamps events with its own clock** *[Proposal]*.

## Networking notes

- The ESP32 needs a **2.4 GHz** network.
- A browser can use the camera only on **HTTPS** pages. That matters for any "record a video in the dashboard" feature (`08-location.md`).
- A cloud host must support long-lived WebSocket connections; a purely serverless host may not *[Unverified for any specific host]*.
- For a stage demo the server can run on a laptop on the same network as the wristband, which avoids relying on venue internet (`15-demo-runbook.md`).

## Security *[Proposal]*

- HTTPS and a **per-wristband token** for the wristband's requests.
- Wi-Fi password and tokens live in a git-ignored `secrets.h` / `.env`, **never in the repo**.
- Authentication for the dashboard (`07-family-and-contacts.md`).

## Open

- **[Open]** Database and hosting.
- **[Open]** Over-the-air firmware updates (nice to have).
- **[Open]** Offline behaviour: queue events on the wristband when Wi-Fi is down.
