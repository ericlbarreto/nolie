# 01. Scope

> Status: **[Proposal]**: first tiering based on the team conversation and on what the hardware can do. The team must confirm it. Last updated: 2026-11-21.
> Source of truth for scope: if something is not here, ask before building it.

## Product model

One wristband per elderly person. The wristband sends events over Wi-Fi to a server. A family dashboard shows the person's status and alerts. Voice features process what the person says. See `09-architecture-and-data.md`.

## UI alignment *[Open: the tiers below are not yet updated]*

The Paper UI (`20-ui-to-api-map.md`) shows more than the tiers cover: an **incident** with an AI **triage** ("Você está bem?" plus 15 s audio), an **escalation** (WhatsApp, then an AI call, then SAMU guidance), **caregiver accounts**, a **family agent** (messages, tasks, insights, conversations), a **virtual wristband** on a phone, near-falls and routine. **Dropped by Eric (2026-11-18): the virtual wristband, near-falls and push-to-talk.** **Update 2026-11-21 (Robério): the virtual wristband is back, for the jury (D12); the wristband listens all the time, with no push-to-talk (D13); near-falls stay out.** Screens and features: `26-features-and-frontend.md`. The team must decide which of these join Must / Should / Nice. Suggested reading: the incident and escalation are the **spine of the demo**; the agent is the second story; near-falls and routine are Nice. See `22-fall-and-incident-plan.md` for Eric's order of work.

## Tiers

Status of each item: ✅ done on the device, 🟡 partly done, ⬜ not started.

### Must (the demo works without anything else)

| # | Item | Area | Status |
|---|---|---|---|
| M1 | Wristband **detects a fall** (impact + stillness check) | Eric | ✅ firmware v2 calibrated on one recording; live test positive (see `03-fall-detection.md`) |
| M2 | **Alarm** with 20 s cancel window and an **SOS** button | Eric | ✅ on the device |
| M3 | Wristband sends events to the server over Wi-Fi (fall, SOS, cancel, heartbeat) | Eric | ⬜ (today the alert only shows on the device screen and the serial port) |
| M4 | Dashboard shows a **live fall alert**, history, and wristband status (online, battery) | Robério | ⬜ |
| M5 | **Simulate fall** backup, on the wristband (button B) and on the dashboard | Eric / Robério | 🟡 device done, dashboard not |

### Should

| # | Item | Area |
|---|---|---|
| S1 | Register family members and phone numbers | Robério + API |
| S2 | Notify the family by message when a fall is confirmed (channel to decide) | Eric |
| S3 | **AI agent phones the family** on a fall and says what happened | Eric (alerts) + Mateus (voice agent) |
| S4 | After a fall, **listen for calls for help** and attach the result to the alert | Mateus |
| S5 | Capture what the person says about **pain, medication and symptoms** and show it on the dashboard | Mateus + Robério |

### Nice

| # | Item |
|---|---|
| N1 | **Monthly report** (PDF) with the person's reports, to take to the doctor |
| N2 | Calendar integration (doctor appointments, reminders) |
| N3 | Cough analysis from audio |
| N4 | Room-level location with Wi-Fi and a floor plan (`08-location.md`) |
| N5 | Medication reminders on the wristband (beeps and screen text) |
| N6 | Inactivity alert (no movement for a long time) |

### Out of scope (for the hackathon)

- GPS and outdoor tracking (needs extra hardware: `02-wristband-hardware.md`, `08-location.md`).
- Voice played from the wristband (it only has a passive buzzer).
- Heart rate (no sensor on the board).
- Medical diagnosis, regulatory approval.
- Custom PCB, final enclosure, certification.

## Cut order *[Proposal]*

If time runs short, cut from the bottom: N-items first, then S5, S4, S3, S2, S1. **Never cut M1 to M5.** Hackathon schedule (D16): submission until 30 Nov, 23h59; final on 12 Dec in São Paulo (`25-product-and-hackathon.md`).

## Demo script *[Proposal]*, see `15-demo-runbook.md`

1. The wristband is on the wrist; the dashboard (on the projector) shows "monitoring, online, battery".
2. The presenter falls (simulated, on something soft) and stays still for a few seconds.
3. The wristband shows "impact, checking" and then sounds the alarm with the countdown.
4. Nobody cancels. The dashboard shows a large red alert with the time.
5. *(If built)* A phone rings with the AI agent's message.
6. *(If built)* The dashboard shows what the person said (pain, medication) on a timeline.
