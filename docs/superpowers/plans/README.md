# Implementation plans (Eric's area: fall detection and alarms)

Design: [`../specs/2026-11-19-fall-incident-system-design.md`](../specs/2026-11-19-fall-incident-system-design.md). The plans below implement it. Each one is written task by task (test first, then code, then commit) and was checked by running its steps on a clean copy of the repository.

| Plan | What it builds | Needs | Needs hardware |
|---|---|---|---|
| [S0](2026-11-19-s0-mic-buzzer-spike.md) | Spike: do the microphone and the buzzer work together? | nothing | yes |
| [P1](2026-11-19-p1-server-foundation.md) | Repository layer (in-memory and MongoDB), seed data | nothing | no |
| [P2](2026-11-19-p2-incident-core.md) | Event protocol, incident state machine, WebSocket, REST, fake wristband | P1 | no |
| [P3](2026-11-19-p3-firmware-stage-1.md) | Wristband firmware: detector, outbox, link, 30 s clip | host tests: nothing; server cross-check and bench: P2 and P4 | on-device tasks only |
| [P4](2026-11-19-p4-escalation.md) | Escalation conductor with simulated channels, dev reply route | P1, P2 | no |
| [P7](2026-11-21-p7-real-channels.md) | Real phone call (Twilio), real WhatsApp message (Cloud API), symptom alert and weekly summary | P1, P2, P4; Task 8 needs Twilio and Meta accounts | no |

## Order

```
S0 (anytime, independent)
P1 -> P2 -> P4 -> P7
P3 (host tests anytime; the server checks need P2/P4)
```

Suggested sequence: P1, P2, P4 on the API side while S0 and P3 are done with the wristband on the desk. S0's result informs an open decision in P3: the clip code always turns the speaker off while recording, so alarm beeps are silent whenever Wi-Fi is up, and `PAUSE_BEEPS_WHILE_RECORDING` does not change that (screen-only alarm, clip after the cancel window, or gating `Speaker.end()` by S0's result).

## Not detailed yet

P5 (clip playback and incident feed for the UI) and P6 (commands to the wristband, triage screen) exist only as outlines in the spec, section 12. P7 is detailed above (it grew from "real WhatsApp message" to the real call and the family notifications). They are detailed after P1 to P4 are green.
