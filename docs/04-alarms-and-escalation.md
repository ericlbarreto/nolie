# 04. Alarms and escalation

> Status: part **[Verified]** on the device (local alarm), the rest **[Proposal]**. Last updated: 2026-11-18. Owner: Eric.

## What exists today (on the wristband)

| Event | What happens |
|---|---|
| Fall detected and person still | Beeps, red flashing screen, **5 s countdown** |
| Button **A** during the alarm | Cancels ("I'm fine") and returns to monitoring |
| Hold button **A** for 1.5 s | **SOS**: sends the alert immediately |
| Button **B** | Simulates a fall (demo and tests) |
| 5 s pass without cancel | Alert state: "ALERT SENT". **Today it only shows on the screen and the serial port**: it is not sent anywhere yet |

## Escalation chain *[Proposal]*

```
Fall detected → local alarm (5 s to cancel)
   → not cancelled → event to the server
        → dashboard alert (live)
        → message to the family (channel to decide)
        → AI agent phones the family and says what happened
        → (optional) trigger listening for calls for help
   → someone acknowledges → alert marked as handled
```

The team's reasoning: **a message may go unseen, a phone call is the most active way to alert someone** *[from the team conversation]*. The call would say who fell, when, and the best known location.

## Rules *[Proposal]*

- **False alarms must be cheap.** The 5 s cancel window is a safeguard; the family should not be called for every knock.
- **Every alert has a lifecycle**: `detected → confirmed → notified → acknowledged / cancelled`, with timestamps, so the dashboard can show what happened.
- **Do not repeat the same alert** to the same person endlessly: define retry and quiet periods.
- **The system alerts; people decide.** Nolie does not call emergency services by itself *[Open: confirm]*.
- If the wristband loses Wi-Fi, it still beeps locally and **keeps the event to send later** *[Proposal; not built]*.

## The AI phone call

- Needs a **telephony provider** and a **voice agent**, with an account and cost. **[Open]** which provider and who creates the account. This must not be set up without the team's decision.
- Needs the family's phone numbers (`07-family-and-contacts.md`) and their **consent** to be called by an automated agent.
- What it says must be factual and short. It must **not** invent a location or a medical state.

## Update from the Paper UI *[Proposal, 2026-11-18]*

The UI replaces the simple cancel window with a **triage** (`20-ui-to-api-map.md`):

1. The wristband asks **"Você está bem?"** (on the screen, with beeps: it cannot speak) with a countdown ("X seconds to notify Maria") and two buttons, *Estou bem* and *Preciso de ajuda agora*, and records **30 s starting at the detection** (D11).
2. The server runs speech-to-text and a classifier (`ok`, `needs_help`, `no_response`, `unclear`). "Estou bem" ends the incident; no answer after about **30 s** starts the escalation.
3. Escalation: **WhatsApp** to the first caregiver (with where the person is) → no reply in **2 minutes** → **AI phone call** to the next → **guidance to call the SAMU 192**.
4. A caregiver closes the incident as *Falso alarme* or *Resolvido*.

On WhatsApp (D28) the fall message carries three reply buttons, *Estou indo*, *Alarme falso* and *Já foi resolvido*, and a link to the alert page. A tap does what the Painel buttons do and the other caregivers who got the alert by WhatsApp are told who answered. Buttons go only to a caregiver who wrote to the Nolie number in the last 23 h 30 (Meta's 24 h window); otherwise the approved template goes and the caregiver answers in the Painel. If Meta refuses the buttons later for the window (131047), the step is resent as the template and the timeline says so. The timeline marks answers that came from WhatsApp (`data.via = "whatsapp"`).

The incident data model and the lifecycle are in `21-accounts-caregivers-incidents.md`; the work plan is in `22-fall-and-incident-plan.md`. Until the team decides (Q16), the firmware keeps the cancel window (5 s since the final demo; 20 s before).

## Open

- **[Open]** Notification channels for the first version (dashboard only, a messaging app, SMS, phone call).
- **[Open]** Who acknowledges an alert and how (dashboard button? replying to the call?).
- **[Open]** Retry, quiet-hours and priority rules.
- **[Open]** Whether the cancel window should vary (shorter at night? longer if the person is slow to react).
