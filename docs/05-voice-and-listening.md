# 05. Voice and listening

> Status: **[Proposal]** from the team conversation, with the hardware constraints we verified. Last updated: 2026-11-18. Owner: Mateus.

## What the team wants

- **Active listening**: the wristband's microphone is on and the AI "makes decisions based on what it hears" *[team conversation: "o microfone tá ligado o tempo todo"]*.
- Pull from what the person says: **pain** (for example "leg pain"), **medication**, **doctor appointments**, **symptoms**, **cough**.
- After a fall, **listen for calls for help** ("socorro") and include that in the alert.
- A **voice agent** that phones the family (`04-alarms-and-escalation.md`).

## Hardware constraints (verified, `02-wristband-hardware.md`)

| Fact | Consequence |
|---|---|
| Microphone SPM1423 (digital) exists; the program reads it only when we code it | Nothing is recorded until our firmware does it; there is no always-on recording by default |
| **200 mAh battery** | Continuous audio plus Wi-Fi drains it quickly *(estimate: 1 to 2 hours; not measured)* |
| Raw audio is about **32 KB/s ≈ 115 MB per hour** (16 kHz, 16 bit, mono) | Heavy for continuous upload |
| Microphone quality for speech recognition | **[Open]**: not tested |
| **No speaker**, only a buzzer | The wristband cannot speak to the person; the voice agent talks to the **family by phone**, not to the elder through the wristband |
| Wi-Fi only | No audio upload outside Wi-Fi coverage |

## Listening modes *[Proposal: decide in `11-decisions.md`]*

| Mode | How it works | Battery | Privacy |
|---|---|---|---|
| **A. Always streaming** | Audio continuously to the server (WebSocket) | Very high | Highest risk |
| **B. Event-triggered clip** | Record 10 to 15 s after a fall or SOS and send it | Low | Low; recommended for the first version |
| **C. On-device detection, upload on trigger** | A small model on the wristband detects loud sounds or a keyword; only then send a clip | Medium | Medium |
| **D. Push to talk** | The person presses a button to leave a note | Very low | Lowest; needs the person to remember |

Recommendation *[Proposal]*: build **B** first (a clip after a fall, to catch "socorro" and give context), then evaluate **C** and **D** for health notes. Mode **A** needs a hardware and privacy decision (battery, consent, LGPD) before building.

## Processing pipeline *[Proposal]*

```
audio clip → speech-to-text (pt-BR) → extraction of facts
   (pain, medication, appointment, symptom, call for help) → events with timestamps
   → dashboard timeline and the monthly report
```

- Store **text and extracted facts**; **do not store raw audio** by default, or purge it quickly *[Proposal; same idea the Mento reference repo used]*.
- Each fact keeps its source: the time, the wristband, and the sentence it came from, so the family can verify it.
- The model must **extract, not interpret**: "said that her leg hurts" yes; "probably has a clot" no.

## Update from the Paper UI *[2026-11-18]*

The UI does **not** show 24/7 listening. It shows two moments where the microphone is on (`20-ui-to-api-map.md`):

1. **Push-to-talk**: the wristband says "Toque para falar"; the display shows "Microfone ligado, Gravando…" and **stops by itself** when the person finishes. The result is a **message ("recado")** such as "o remédio tá acabando": the agent notes it, notifies the family and creates a task.
2. **After a possible fall**: the wristband asks "Você está bem?" and records **15 seconds** for triage.

**Update 2026-11-21 (Robério, D13):** the product behaviour is **always listening, with no tap to talk**: the person just speaks and the agent picks up what matters. How the real wristband does it is Q21 (Mateus). The 30 s clip after a fall (D11) stays.

**Update 2026-11-18 (Eric):** push-to-talk (mode D) is **dropped**. The wanted behaviour is a clip of **30 seconds recorded from the moment a fall is detected**, to play on the alert screen (mode B). **24/7 listening is Mateus's area** (Eric, 2026-11-18). Eric's part is only the 30 s clip after a fall, saved so the UI and this pipeline can fetch it (`24-api-contract-draft.md`). The continuous mode (A) still needs the hardware and privacy decision described above (Q21).

## Open questions

- **[Open]** Which listening mode for the demo and which for later.
- **[Open]** Speech-to-text provider and the voice-agent provider (cost, accounts).
- **[Open]** Whether to test a board with a better microphone and a real speaker.
- **[Open]** Cough analysis: what exactly is detected and how it is presented without implying a diagnosis (`10-privacy-lgpd-security.md`).
- **[Open]** Consent flow: how the elderly person (or their legal guardian) agrees to be listened to.
