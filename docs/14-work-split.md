# 14. Work split

> Status: the three areas are a **[Decision]** (stated by Eric); the details are a **[Proposal]**. Last updated: 2026-11-18.

## The three areas

| Person | Area | One-line mission |
|---|---|---|
| **Roberto** | **Front end** (`web/`) | The family dashboard: live alerts, wristband status, history, contacts, health timeline and reports |
| **Eric** | **Fall detection and alarms** (`firmware/`, `api/alerts/`) | The wristband program (detection, alarm, Wi-Fi) and the server logic that turns events into alerts and escalation |
| **Mateus** | **Voice** (`api/voice/`) | Listening, speech to text, extraction of pain / medication / symptoms, the voice agent for phone calls |

## Folder ownership

| Path | Owner | Others may |
|---|---|---|
| `web/**` | Roberto | Read only |
| `api/alerts/**` | Eric | Read only |
| `firmware/**` | Eric | Read only |
| `api/voice/**` | Mateus | Read only |
| `shared/**` | **Shared** (agreed shapes) | Additive PR only, with a message to the other two |
| `api/` skeleton (server bootstrap, config, wiring) | **[Open]** one person creates it (Q8 in `11-decisions.md`) | Small additive edits, announced |
| `docs/**` | The person who changes the behaviour updates the doc | |

## Who owns which scope item (`01-scope.md`)

| Item | Roberto | Eric | Mateus |
|---|---|---|---|
| M1 Fall detection | | **owner** | |
| M2 Alarm, cancel, SOS | | **owner** | |
| M3 Wristband events over Wi-Fi | consumes | **owner** | |
| M4 Dashboard live alert, history, status | **owner** | provides events | |
| M5 Simulate fall (device and dashboard) | dashboard button | device button | |
| S1 Family registration | **owner** | | |
| S2 Notify the family (message) | UI to configure | **owner** | |
| S3 AI agent phones the family | | triggers on a fall | **owner** (voice agent) |
| S4 Listen for calls for help after a fall | shows the result | triggers the recording | **owner** |
| S5 Pain / medication / symptom capture | shows it | | **owner** |
| N1 Monthly report | **owner** (PDF, view) | | provides the data |

## Handoffs

| From → To | What | Shape lives in |
|---|---|---|
| Eric → Roberto | Alert events and wristband status (`fall_confirmed`, `sos`, `heartbeat`...) | `shared/` |
| Eric → Mateus | "Record an audio clip now" after a fall; the clip itself | `shared/` |
| Mateus → Roberto | Extracted health records (`type`, `detail`, `occurred_at`, `source_excerpt`) | `shared/` |
| Roberto → Eric | Contacts and their priority (who to notify) | `shared/` |

## How to work without waiting for each other

- **Roberto** builds screens from **fixture events** with the agreed shape; no need for the real wristband.
- **Eric** tests the wristband and the alert logic with simulated events and the device buttons.
- **Mateus** builds the voice pipeline from sample audio clips.
- On integration day the real events replace the fixtures and, because everyone used the same shapes, it fits.

## Checkpoints *[Open]*

Dates are not recorded. Suggested, once the hackathon schedule is known (Q1): (1) shapes agreed in `shared/`; (2) wristband → server → dashboard working with a fake fall; (3) Must items complete and the demo script runs twice; (4) feature freeze, then rehearsal. **Nobody starts a Should item before Must is done.**

## When someone finishes early

Test another area's output against the shared shapes before starting something new. Roberto can help Mateus with the health timeline; Eric can help Roberto with the alert screen; Mateus can help Eric with the escalation.
