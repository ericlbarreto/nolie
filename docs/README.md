# Nolie documentation

Index. Documents are numbered in suggested reading order. **00, 01, 11 and 13 are mandatory** for anyone working on the project.

| # | Document | Purpose |
|---|---|---|
| 00 | [Product vision](00-product-vision.md) | What it is, for whom, the problem, what it is not |
| 01 | [Scope](01-scope.md) | **Source of truth for scope**: Must / Should / Nice / Out, cut order, demo script |
| 02 | [Wristband hardware](02-wristband-hardware.md) | The M5StickC Plus2: what it has, what it does not have, limits that shape the scope |
| 03 | [Fall detection](03-fall-detection.md) | Algorithm, calibrated thresholds, the recorded data, known limits |
| 04 | [Alarms and escalation](04-alarms-and-escalation.md) | Cancel window, SOS, notifying the family, the AI phone call |
| 05 | [Voice and listening](05-voice-and-listening.md) | Active listening, calls for help, speech processing, hardware constraints |
| 06 | [Health insights and reports](06-health-insights-and-reports.md) | Pain, medication, symptoms, appointments, monthly report for the doctor |
| 07 | [Family and contacts](07-family-and-contacts.md) | Registering family members and phone numbers |
| 08 | [Location](08-location.md) | Room-level location with Wi-Fi, floor plan, what is not possible outdoors |
| 09 | [Architecture and data](09-architecture-and-data.md) | **Technical overview**: components, stack, connections, data model, what is built and what is missing |
| 10 | [Privacy, LGPD and security](10-privacy-lgpd-security.md) | Sensitive data, consent, retention, limits on what the system may infer |
| 11 | [Decisions](11-decisions.md) | Log of decisions made and open questions |
| 12 | [Glossary](12-glossary.md) | Project vocabulary |
| 13 | [Working rules](13-working-rules.md) | How we work in parallel |
| 14 | [Work split](14-work-split.md) | The three areas, ownership by folder, contracts, checkpoints |
| 15 | [Demo runbook](15-demo-runbook.md) | Preparation checklist, demo script, fallbacks |
| 16 | [Repository structure](16-repo-structure.md) | Folders, dependency rules |
| 17 | [UI references](17-ui-references.md) | Paper design file and links |
| 18 | [Research log](18-research-log.md) | What we researched, with dates and sources |
| 19 | [API design](19-api-design.md) | Framework choice, WebSocket endpoints, message protocol, audio 24/7, phone location, what is installed |
| 20 | [UI to API map](20-ui-to-api-map.md) | What the Paper UI shows, screen by screen to endpoints, and where the UI and the current work do not match |
| 21 | [Accounts, caregivers and incidents](21-accounts-caregivers-incidents.md) | Data model: caregivers (not only family), roles, incidents, escalation policy, tasks |
| 22 | [Fall and incident plan](22-fall-and-incident-plan.md) | Eric's work packages, in order, with "done when" and risks |
| 23 | [Phone connection](23-phone-connection.md) | Location from the phone and the wristband link: researched options and recommendation |
| 24 | [API contract draft](24-api-contract-draft.md) | The API mapped from the calibrated detector and the UI: events, the 30 s audio clip, commands, REST, incident assembly |
| 25 | [Product and hackathon](25-product-and-hackathon.md) | Problem, differentiators, the 5 features, how the jury tests, visual identity, Hack Brasil rules and dates |
| 26 | [Features and front end](26-features-and-frontend.md) | Feature detail, the 5 screens and their states, visual rules, front-end stack and folders, virtual wristband notes |
| 27 | [Active listening API](27-active-listening-api.md) | The listening module inside the API: what it does, architecture and where it lives, data, routes, providers, security, limits, how to run and test it, technical decisions |
| — | [Design spec and implementation plans](superpowers/plans/README.md) | The approved fall-incident design and the step-by-step plans (S0, P1 to P4) that implement it |

## Document conventions

- Each document starts with **status** and **last updated**.
- Statements are labelled: **[Decision]**, **[Proposal]**, **[Verified]**, **[Unverified]**, **[Open]**, **[Out of scope]**.
  - **[Decision]**: the team decided it.
  - **[Proposal]**: suggested, not yet confirmed by the team.
  - **[Verified]**: checked against a source or tested on the real hardware (the source or test is named).
  - **[Unverified]**: believed true, not checked.
  - **[Open]**: a question the team must answer.
- External facts (prices, specs, statistics) are always dated and sourced.
