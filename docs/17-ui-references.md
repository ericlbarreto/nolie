# 17. UI references

> Status: **to be filled in.** The assistant could not read the team's prototypes. Last updated: 2026-11-18. Owner: Roberto.

## The team's prototypes

| What | Link | Status |
|---|---|---|
| Features and front-end document | https://claude.ai/artifact/56xzKcnjAtV8b6Bpsh7Enz | **Not readable** by the assistant: access denied (not shared with it) |
| Features and front-end document (second) | https://claude.ai/artifact/UcrDGpFBHkhCY6afgHr8JX | **Not readable** by the assistant: access denied |
| UI design (Paper) | https://app.paper.design/file/01M7FVECGTA4CGZSRCQ4QZJX60/p-2-0/3OD-0 | **Not readable** by the assistant (private) |

> Keep this repository private while these links are here, or remove them before publishing.

## What to add here (Roberto)

- Export the two documents as **Markdown or PDF** and put the key decisions in this file (or paste the text to an assistant to summarize).
- Add **screenshots** of the main Paper screens and a one-line description of each.
- Record the **design tokens** (colors, fonts, spacing) once chosen.

## Screens the docs imply *[Proposal; check against the prototype]*

| Screen | Purpose | Related doc |
|---|---|---|
| Home / status | Person status: monitoring, online, battery, last alert | `01-scope.md` M4 |
| **Live alert** | Large red alert on a fall: who, when, where, what to do; acknowledge | `04-alarms-and-escalation.md` |
| History | Falls, SOS, cancelled alarms, wristband offline periods | `09-architecture-and-data.md` |
| Family and contacts | Register people, phone numbers, priority | `07-family-and-contacts.md` |
| Health timeline | What the person reported: pain, medication, symptoms | `06-health-insights-and-reports.md` |
| Monthly report | Summary to take to the doctor (PDF) | `06-health-insights-and-reports.md` |
| Simulate fall | Demo fallback button | `15-demo-runbook.md` |
| Setup / pairing | Pair a wristband with a person and a Wi-Fi network | `07-family-and-contacts.md` |

## UI principles *[Proposal]*

- The alert screen is **the most important screen**: readable from the back of a room, one clear action.
- The UI is in **pt-BR**.
- Show **"simulated data"** whenever data is not real.
- Never show wording that implies a diagnosis (`10-privacy-lgpd-security.md`).
