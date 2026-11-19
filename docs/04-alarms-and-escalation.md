# 04. Alarms and escalation

> Status: part **[Verified]** on the device (local alarm), the rest **[Proposal]**. Last updated: 2026-11-18. Owner: Eric.

## What exists today (on the wristband)

| Event | What happens |
|---|---|
| Fall detected and person still | Beeps, red flashing screen, **20 s countdown** |
| Button **A** during the alarm | Cancels ("I'm fine") and returns to monitoring |
| Hold button **A** for 1.5 s | **SOS**: sends the alert immediately |
| Button **B** | Simulates a fall (demo and tests) |
| 20 s pass without cancel | Alert state: "ALERT SENT". **Today it only shows on the screen and the serial port**: it is not sent anywhere yet |

## Escalation chain *[Proposal]*

```
Fall detected → local alarm (20 s to cancel)
   → not cancelled → event to the server
        → dashboard alert (live)
        → message to the family (channel to decide)
        → AI agent phones the family and says what happened
        → (optional) trigger listening for calls for help
   → someone acknowledges → alert marked as handled
```

The team's reasoning: **a message may go unseen, a phone call is the most active way to alert someone** *[from the team conversation]*. The call would say who fell, when, and the best known location.

## Rules *[Proposal]*

- **False alarms must be cheap.** The 20 s cancel window is a safeguard; the family should not be called for every knock.
- **Every alert has a lifecycle**: `detected → confirmed → notified → acknowledged / cancelled`, with timestamps, so the dashboard can show what happened.
- **Do not repeat the same alert** to the same person endlessly: define retry and quiet periods.
- **The system alerts; people decide.** Nolie does not call emergency services by itself *[Open: confirm]*.
- If the wristband loses Wi-Fi, it still beeps locally and **keeps the event to send later** *[Proposal; not built]*.

## The AI phone call

- Needs a **telephony provider** and a **voice agent**, with an account and cost. **[Open]** which provider and who creates the account. This must not be set up without the team's decision.
- Needs the family's phone numbers (`07-family-and-contacts.md`) and their **consent** to be called by an automated agent.
- What it says must be factual and short. It must **not** invent a location or a medical state.

## Open

- **[Open]** Notification channels for the first version (dashboard only, a messaging app, SMS, phone call).
- **[Open]** Who acknowledges an alert and how (dashboard button? replying to the call?).
- **[Open]** Retry, quiet-hours and priority rules.
- **[Open]** Whether the cancel window should vary (shorter at night? longer if the person is slow to react).
