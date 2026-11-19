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
| D9 | **The calibrated detector (v2) is the source of truth for fall detection**; the API and the UI follow it (Eric, 2026-11-18). The UI's sample "Impacto 3,6 g" is replaced by the real measured values. | Eric: follow what was calibrated. Resolves Q15. |
| D10 | **Out of scope: near-fall detection and push-to-talk** (Eric, 2026-11-18). | Eric: "não precisa se preocupar". Resolves Q20 for near-falls. |
| D11 | **Record 30 seconds of audio starting when the fall is detected**, to show in the alert screen (Eric, 2026-11-18). The API carries it as an audio clip (`24-api-contract-draft.md`). | Eric. Matches the UI's "sem resposta em 30 s". Continuous "24/7" listening is **Mateus's area** (Q21), not part of this clip. |
| D8 | **The demo uses the real wristband**, not a "virtual wristband" in a phone browser (Eric, 2026-11-18). Location from the phone is a **quick win if cheap**, otherwise it is skipped (`23-phone-connection.md`). | Eric: "a pulseira de verdade". The Paper screens for the virtual wristband are not planned; the Visor (real display) screens are. |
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
| P7 | The **Paper UI is the reference for the product flow** (fall → triage → escalation → resolution, plus the family agent). The API follows it (`20-ui-to-api-map.md`). | Eric asked to map the API from the UI. Mismatches are listed there and in Q15 to Q20. |
| P8 | **Caregiver, not family**: people who look after someone are `CareMembership`s with a free label ("filha", "vizinho") and a `kind`; the system never assumes family (`21-accounts-caregivers-incidents.md`). | Eric: a caregiver is not necessarily a relative. |
| P9 | For location from the phone: an **iPhone Shortcut that posts the location over HTTP** to the server (`POST /api/persons/:id/location`, already implemented); fall back to the registered place. Native app with Bluetooth is later (`23-phone-connection.md`). | A quick win with no app and no browser page; untested on an iPhone. |

## Open

| # | Question | Owner | Notes |
|---|---|---|---|
| Q1 | Hackathon dates, freeze time, and demo date. | Team | Needed for the cut order in `01-scope.md`. |
| Q2 | **Always-on microphone** or event-triggered / push-to-talk? | Team | Battery (200 mAh), audio volume, microphone quality and LGPD. The Paper UI showed push-to-talk plus a clip after a fall; **Eric dropped push-to-talk and wants 30 s recorded from the detection (D11)**; what "24/7" means is Q21. |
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
| Q14 | The **phone**: native app or web page? Does the wristband talk to the phone over Bluetooth, or only through the server? | Team | Background location and Bluetooth need a native app (`19-api-design.md`). Options and recommendation in `23-phone-connection.md`. |
| Q15 | ~~The UI sample shows "Impacto 3,6 g"; the detector needs 7.5 g.~~ **Resolved by D9**: follow the calibrated detector; the UI shows real values. | Eric, Roberto | `20-ui-to-api-map.md`, `03-fall-detection.md`. |
| Q16 | Replace the 20 s cancel window with the UI's **triage** (question on screen, 15 s audio, AI result)? Fallback: buttons only. | Team | `22-fall-and-incident-plan.md` P3. The wristband cannot speak the question. |
| Q17 | Providers for **WhatsApp** and **AI phone calls**; contact consent. Same as Q3, now also drawn in the UI. | Team | Simulated adapters keep the demo running without accounts. |
| Q18 | May the **agent change the fall sensitivity** (the UI says it did)? Under which limits and approvals? | Team | `22-fall-and-incident-plan.md` P8. Safety-relevant. |
| Q19 | **Accounts and caregivers**: login method, roles (owner, caregiver, viewer), who builds it, and what each role can see. | Team | `21-accounts-caregivers-incidents.md`. Not assigned in `14-work-split.md`. |
| Q20 | ~~Near-fall~~ **dropped by D10**. Is **"left the bed on time"** (routine) detection in scope? The UI shows it; it was never designed or tested. | Team | `22-fall-and-incident-plan.md`. |
| Q21 | **Continuous "24/7" listening**: the microphone ready all the time, a rolling pre-roll in RAM, or continuous upload to the server? | **Mateus** | Eric said it is Mateus's area (2026-11-18). Continuous upload is about 115 MB per hour per wristband and a heavy drain on a 200 mAh battery; see `05-voice-and-listening.md`. |

## How to use this file

- Make a decision → move it from Open or Proposed to Decided with a short rationale.
- If a decision reverses a previous one, add a new row and mention the one it supersedes.
- Update the topic doc and `01-scope.md` if scope changes.
