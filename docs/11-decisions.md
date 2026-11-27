# 11. Decisions

> Living log. Add new entries at the top of each section. Last updated: 2026-11-24.

## Decided

| # | Decision | Rationale |
|---|---|---|
| D26 | **"Limpar relatos" on `/pulseira?dev=1` stays available until the final delivery** (Robério, 2026-11-24). For the final jury link the API runs with `DEV_TOOLS=0`; the panel already shows "Ferramentas de teste desligadas no servidor" on a 403. | The reset helps rehearsals; it must not be in the jury's hands. |
| D25 | **The place of an alert comes from the phone locator** (Robério, 2026-11-24). The phone test and the demo run with `SEED_ADDRESS=0` on a fresh database (an existing one keeps its address: the seed only fills what is missing), so an alert shows the phone's last location (with its age and a map link) or "Local não informado". One fictional address stays only for tests and for runs without the flag. Never a room (Q4). | With no address, the pharmacy search has no anchor until it uses the phone location (follow-up, Mateus). |
| D24 | **"Estou bem, foi engano" is hidden after help was triggered when the API is on** (Robério, 2026-11-24). The screen says "Se foi engano, avise a família pelo telefone." | A device cannot cancel once escalating (`api/src/alerts/incident/state-machine.ts`); a false alarm is a caregiver action. |
| D23 | **One "Começar" tap asks for motion, then the microphone, unlocks audio and requests a screen wake lock**; location is a separate, optional tap ("Compartilhar localização") with a "Parar de compartilhar" control (Robério, 2026-11-24). On iPhone `DeviceMotionEvent.requestPermission()` is the first call in the handler. | iOS only grants motion inside a user gesture. Consent and an off switch for location (`10-privacy-lgpd-security.md`). |
| D22 | **The virtual wristband shows no battery** (Robério, 2026-11-24). `heartbeat.battery` is optional in the protocol; the phone never reads or sends one. The physical wristband keeps reporting its battery. | iPhone has no Battery API; a made-up level would be a fake device value. |
| D21 | **Always listening on the virtual wristband** (D13 implemented): listening starts by itself after "Começar" and never stops on idle; voice activity detection cuts phrases, the server transcribes them and the agent turns them into a recado or tarefa on `/agente`. No spoken output: acknowledgements are text on screen (Robério, 2026-11-24). | Same product behaviour as D13 on the phone. The text-to-speech of the voice lab is not used. |
| D20 | **The answer window is `triage_wait_s`** from the person's escalation policy (20 s when missing), starting at the alarm; no copy hard-codes "30 s" for the answer (30 s is only the audio clip, D11) (Robério, 2026-11-24). | The window is a policy value, not a screen constant. |
| D19 | **Silent fall: when the countdown ends with no answer, the device sends `fall_confirmed`** (Robério, 2026-11-24). The firmware does the same (`firmware/wristband/wristband.ino`); the server has no triage timer, so without it the incident would stay in `alarm`. The phone fall comes from the phone motion sensor (detector `phone-v1`, `03-fall-detection.md`) or from "Simular queda". Flow A below. | One protocol for the real and the virtual wristband. |
| D18 | **Google Agenda by "Conectar com o Google" (OAuth)** with the minimal scope `calendar.app.created`: the app creates its own calendar "Nolie – <name>" and sees nothing else; the service account stays as an advanced option; the Google event carries only a title and a time (Mateus, 2026-11-22). | The caregiver connects in a few clicks. While the Google consent screen is in "Testing", only listed test users can connect and the authorization expires in about 7 days. Details in `27-active-listening-api.md`. |
| D17 | **The active-listening API lives inside the API** (`api/src/voice`, option B), not as a separate service (Mateus, 2026-11-22). It shares the repository (people, caregivers), the live bus and the CORS/token of the API, and runs its worker in the same process. | A separate service could not push live updates through the in-memory bus and would double the connections, configuration and deploy. The engine stays behind interfaces so it can be extracted later. See `27-active-listening-api.md`, section 3. |
| D16 | **Hackathon dates** (Robério, 2026-11-21, checked on the regulamento): submission until **30 Nov, 23h59** (Brasília); finalists on 2 Dec, attendance confirmed by 4 Dec; repo frozen from the deadline to the final; **in-person final in São Paulo on 12 Dec**. The repository must be **public** until at least 15 Dec. | Resolves Q1. Detail in `25-product-and-hackathon.md`. |
| D15 | **Front-end stack: React + Vite + TypeScript, React Router, TanStack Query, Tailwind + shadcn/ui**, in `web/` (Robério, 2026-11-21). Not Next.js. | The app is static and needs no server rendering. Replaces the `web/` part of P4. Detail in `26-features-and-frontend.md`. |
| D14 | **No "simulated data" badge** in the UI (Robério, 2026-11-21). The footer "Dados sintéticos. Não substitui o 192." stays as designed. | Removes the badge rule from `AGENTS.md`, `10-privacy-lgpd-security.md` and `13-working-rules.md`. |
| D13 | **The wristband listens all the time; there is no "tap to talk"** (Robério, 2026-11-21). The person just speaks and the agent picks up what matters. | Confirms the drop of push-to-talk in D10 and sets the product behaviour asked in Q2. **How** the real wristband does it (battery, upload, on-device detection) stays Q21 (Mateus). The Paper wristband screens ("Toque para falar", "Gravando", "Parar") must be redrawn. |
| D12 | **The jury tests with a virtual wristband on their phone** (Robério, 2026-11-21). The jury has no access to the real wristband. The real wristband is used in the video and at the final. | **Supersedes D8 in part**: the real wristband stays for the video and the final; the virtual wristband in a phone browser is now **planned** (`26-features-and-frontend.md`). |
| D1 | The product name is **Nolie** (Eric, 2026-11-18). An earlier spelling in a call transcript was a dictation error. | Team's choice. Trademark and domain availability **not checked**. |
| D2 | **Prototype hardware: M5StickC Plus2.** One unit bought used in Grande Recife. | All-in-one (motion sensor, buzzer, microphone, Wi-Fi, battery); no soldering; available in Brazil. M5Stack lists it as end of life (`02-wristband-hardware.md`). |
| D3 | **Fall-detection v2** with thresholds 7.5 g (strong) or 5 g with free fall, and a tolerant stillness check (`03-fall-detection.md`). | Calibrated on a recording: taps reached 6.9 g and caused false alarms with v1. Live test by Eric was positive. Validated on one person only. |
| D4 | **Work split**: Robério = front end, Eric = fall detection and alarms, Mateus = voice (`14-work-split.md`). | Stated by Eric. |
| D5 | **Simple repo layout**: `web/`, `api/` (with `alerts/` and `voice/`), `firmware/`, `shared/`, `docs/`. **No prompts folder; product documentation only** in `docs/` (Eric, 2026-11-18). | Easier for three people than a full monorepo with many packages (`16-repo-structure.md`). |
| D9 | **The calibrated detector (v2) is the source of truth for fall detection**; the API and the UI follow it (Eric, 2026-11-18). The UI's sample "Impacto 3,6 g" is replaced by the real measured values. | Eric: follow what was calibrated. Resolves Q15. |
| D10 | **Out of scope: near-fall detection and push-to-talk** (Eric, 2026-11-18). | Eric: "não precisa se preocupar". Resolves Q20 for near-falls. |
| D11 | **Record 30 seconds of audio starting when the fall is detected**, to show in the alert screen (Eric, 2026-11-18). The API carries it as an audio clip (`24-api-contract-draft.md`). | Eric. Matches the UI's "sem resposta em 30 s". Continuous "24/7" listening is **Mateus's area** (Q21), not part of this clip. |
| D8 | *(Superseded in part by D12: the jury uses a virtual wristband.)* **The demo uses the real wristband**, not a "virtual wristband" in a phone browser (Eric, 2026-11-18). Location from the phone is a **quick win if cheap**, otherwise it is skipped (`23-phone-connection.md`). | Eric: "a pulseira de verdade". The Paper screens for the virtual wristband are not planned; the Visor (real display) screens are. |
| D6 | **For the stage demo, no location sensing**: the dashboard only needs to show that the person fell, with a fixed place ("Auditorium") from the registration. | Eric: the presenter will be on stage and "it does not need to know it was the stage". Removes the riskiest part of the demo. |

## Proposed, awaiting the team

| # | Proposal | Notes |
|---|---|---|
| P1 | Repo language: **English** for the repo, **pt-BR** for the product (as in the Mento reference repo). | Alternative: everything in Portuguese. Switching later means rewriting the docs. |
| P2 | For the demo, run the server on a **laptop on the same Wi-Fi** as the wristband (portable router or phone hotspot at 2.4 GHz). | Avoids depending on venue internet. |
| P3 | First listening mode = **event-triggered clip** after a fall (`05-voice-and-listening.md`). | The team's conversation assumes always-on listening; hardware and privacy need a decision. |
| P4 | Stack: ~~Next.js~~ **Vite + React (D15)** (web), **Fastify** (api), **Zod** contracts (`09-architecture-and-data.md`). | Same as the Mento reference repo. |
| P5 | **API in Fastify, WebSocket first**: three endpoints (`/ws/device`, `/ws/dashboard`, `/ws/phone`) plus REST for non-real-time data (`19-api-design.md`). | Binary frames allow audio later; the phone can provide location. NestJS only if the team already knows it. |
| P6 | **pnpm workspace** with `api/` and `shared/` (a package of draft Zod contracts); `web/` joins when Robério creates it (`16-repo-structure.md`). | Shared shapes without copy-paste. |
| P7 | The **Paper UI is the reference for the product flow** (fall → triage → escalation → resolution, plus the family agent). The API follows it (`20-ui-to-api-map.md`). | Eric asked to map the API from the UI. Mismatches are listed there and in Q15 to Q20. |
| P8 | **Caregiver, not family**: people who look after someone are `CareMembership`s with a free label ("filha", "vizinho") and a `kind`; the system never assumes family (`21-accounts-caregivers-incidents.md`). | Eric: a caregiver is not necessarily a relative. |
| P9 | For location from the phone: an **iPhone Shortcut that posts the location over HTTP** to the server (`POST /api/persons/:id/location`, already implemented); fall back to the registered place. Native app with Bluetooth is later (`23-phone-connection.md`). | A quick win with no app and no browser page; untested on an iPhone. |
| P10 | **Flow B, the phone as locator while a real wristband exists** *(not built)*: the M5Stick listens, detects and alarms over Wi-Fi and has no GPS; the elder's phone only reports its location, in the background, by an iPhone Shortcut automation (or a future app) posting `POST /api/persons/:id/location`. The server joins both by person. Flow A (decisions D19 to D26) is the phone as the whole wristband, built. Recipe in `28-test-on-a-phone.md`. | A web page cannot report in the background; the Shortcut is the cheap path, still unverified on an iPhone. |

## Open

| # | Question | Owner | Notes |
|---|---|---|---|
| Q1 | ~~Hackathon dates, freeze time, and demo date.~~ **Resolved by D16.** | Team | `25-product-and-hackathon.md`. |
| Q2 | **Answered by D13 for the product: always listening, no push-to-talk.** Implementation is Q21. Original question: **always-on microphone** or event-triggered / push-to-talk? | Team | Battery (200 mAh), audio volume, microphone quality and LGPD. The Paper UI showed push-to-talk plus a clip after a fall; **Eric dropped push-to-talk and wants 30 s recorded from the detection (D11)**; what "24/7" means is Q21. |
| Q3 | Which **telephony provider** and **voice agent** for the call to the family? Who creates the account and pays? | Team | `04-alarms-and-escalation.md`. |
| Q4 | **Location**: only rooms at home by Wi-Fi, or does the product assume the phone provides location? | Team | **Answered (Eric, 2026-11-23): no rooms.** Messages say the phone's last location (with its age and a map link) when recent, otherwise the registered home address. See `08-location.md` and `superpowers/plans/EXECUTION-NOTES.md`. |
| Q5 | How to word health insights without implying a diagnosis; regulatory position (ANVISA). | Team | `10-privacy-lgpd-security.md`. |
| Q6 | Database and hosting. | Team | `09-architecture-and-data.md`. |
| Q7 | Dashboard login and consent flow. | Team | `07-family-and-contacts.md`. |
| Q8 | Who creates the `api/` skeleton and the first `shared/` contracts. | Team | Suggested: one person, with the others reviewing. |
| Q9 | Final enclosure: who prints the 3D case; which strap; a spare unit. | Team | The conversation mentions a 3D print and a watch kit. |
| Q10 | First market: families (B2C) or care homes and clinics. | Team | `00-product-vision.md`. |
| Q11 | ~~The two Claude documents were not readable.~~ **Resolved:** they are now in the repo as `25-product-and-hackathon.md` and `26-features-and-frontend.md` (2026-11-21). | Robério | `17-ui-references.md`. |
| Q12 | **Fastify or NestJS** for `api/`? (Express and Hono are fallbacks.) | Team | `19-api-design.md`. Fastify is installed in the skeleton; switching early is cheap. |
| Q13 | **Audio frame format** and listening mode over WebSocket (clip after a fall, on-device detection, or continuous). | Team (Mateus, Eric) | `19-api-design.md`; related to Q2. |
| Q14 | The **phone**: native app or web page? Does the wristband talk to the phone over Bluetooth, or only through the server? | Team | Background location and Bluetooth need a native app (`19-api-design.md`). Options and recommendation in `23-phone-connection.md`. |
| Q15 | ~~The UI sample shows "Impacto 3,6 g"; the detector needs 7.5 g.~~ **Resolved by D9**: follow the calibrated detector; the UI shows real values. | Eric, Robério | `20-ui-to-api-map.md`, `03-fall-detection.md`. |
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
