# 11. Decisions

> Living log. Add new entries at the top of each section. Last updated: 2026-11-18.

## Decided

| # | Decision | Rationale |
|---|---|---|
| D1 | The product name is **Nolie** (Eric, 2026-11-18). An earlier spelling in a call transcript was a dictation error. | Team's choice. Trademark and domain availability **not checked**. |
| D2 | **Prototype hardware: M5StickC Plus2.** One unit bought used in Grande Recife. | All-in-one (motion sensor, buzzer, microphone, Wi-Fi, battery); no soldering; available in Brazil. M5Stack lists it as end of life (`02-wristband-hardware.md`). |
| D3 | **Fall-detection v2** with thresholds 7.5 g (strong) or 5 g with free fall, and a tolerant stillness check (`03-fall-detection.md`). | Calibrated on a recording: taps reached 6.9 g and caused false alarms with v1. Live test by Eric was positive. Validated on one person only. |
| D4 | **Work split**: Roberto = front end, Eric = fall detection and alarms, Mateus = voice (`14-work-split.md`). | Stated by Eric. |
| D5 | **Simple repo layout**: `web/`, `api/` (with `alerts/` and `voice/`), `firmware/`, `shared/`, `docs/`. **No prompts folder; product documentation only** in `docs/` (Eric, 2026-11-18). | Easier for three people than a full monorepo with many packages (`16-repo-structure.md`). |
| D6 | **For the stage demo, no location sensing**: the dashboard only needs to show that the person fell, with a fixed place ("Auditorium") from the registration. | Eric: the presenter will be on stage and "it does not need to know it was the stage". Removes the riskiest part of the demo. |

## Proposed, awaiting the team

| # | Proposal | Notes |
|---|---|---|
| P1 | Repo language: **English** for the repo, **pt-BR** for the product (as in the Mento reference repo). | Alternative: everything in Portuguese. Switching later means rewriting the docs. |
| P2 | For the demo, run the server on a **laptop on the same Wi-Fi** as the wristband (portable router or phone hotspot at 2.4 GHz). | Avoids depending on venue internet. |
| P3 | First listening mode = **event-triggered clip** after a fall (`05-voice-and-listening.md`). | The team's conversation assumes always-on listening; hardware and privacy need a decision. |
| P4 | Stack: **Next.js** (web), **Fastify** (api), **Zod** contracts (`09-architecture-and-data.md`). | Same as the Mento reference repo. |
| P5 | **API in Fastify, WebSocket first**: three endpoints (`/ws/device`, `/ws/dashboard`, `/ws/phone`) plus REST for non-real-time data (`19-api-design.md`). | Binary frames allow audio later; the phone can provide location. NestJS only if the team already knows it. |
| P6 | **pnpm workspace** with `api/` and `shared/` (a package of draft Zod contracts); `web/` joins when Roberto creates it (`16-repo-structure.md`). | Shared shapes without copy-paste. |

## Open

| # | Question | Owner | Notes |
|---|---|---|---|
| Q1 | Hackathon dates, freeze time, and demo date. | Team | Needed for the cut order in `01-scope.md`. |
| Q2 | **Always-on microphone** or event-triggered / push-to-talk? | Team | Battery (200 mAh), audio volume, microphone quality and LGPD. |
| Q3 | Which **telephony provider** and **voice agent** for the call to the family? Who creates the account and pays? | Team | `04-alarms-and-escalation.md`. |
| Q4 | **Location**: only rooms at home by Wi-Fi, or does the product assume the phone provides location? | Team | `08-location.md`. |
| Q5 | How to word health insights without implying a diagnosis; regulatory position (ANVISA). | Team | `10-privacy-lgpd-security.md`. |
| Q6 | Database and hosting. | Team | `09-architecture-and-data.md`. |
| Q7 | Dashboard login and consent flow. | Team | `07-family-and-contacts.md`. |
| Q8 | Who creates the `api/` skeleton and the first `shared/` contracts. | Team | Suggested: one person, with the others reviewing. |
| Q9 | Final enclosure: who prints the 3D case; which strap; a spare unit. | Team | The conversation mentions a 3D print and a watch kit. |
| Q10 | First market: families (B2C) or care homes and clinics. | Team | `00-product-vision.md`. |
| Q11 | The UI prototypes (two Claude documents and a Paper file) were **not readable** by the assistant; export them or paste the text. | Eric | `17-ui-references.md`. |
| Q12 | **Fastify or NestJS** for `api/`? (Express and Hono are fallbacks.) | Team | `19-api-design.md`. Fastify is installed in the skeleton; switching early is cheap. |
| Q13 | **Audio frame format** and listening mode over WebSocket (clip after a fall, on-device detection, or continuous). | Team (Mateus, Eric) | `19-api-design.md`; related to Q2. |
| Q14 | The **phone**: native app or web page? Does the wristband talk to the phone over Bluetooth, or only through the server? | Team | Background location and Bluetooth need a native app (`19-api-design.md`). |

## How to use this file

- Make a decision → move it from Open or Proposed to Decided with a short rationale.
- If a decision reverses a previous one, add a new row and mention the one it supersedes.
- Update the topic doc and `01-scope.md` if scope changes.
