# 20. UI to API map

> Status: **[Verified]** against the Paper file as read on 2026-11-18 (the file is view-only public; the screens are in Brazilian Portuguese and marked "Dados sintéticos"). The API side is a **[Proposal]**. Last updated: 2026-11-21.
> Source: the Paper file linked in `17-ui-references.md`. The two Claude documents mentioned there were not readable.

> **Implemented 2026-11-22 (Agente screen):** `GET /api/persons/:id/messages`, `tasks` (+ `claim`, `assign`, `ask-group`, `done`), `insights` and `members` exist, fed by the active-listening module (`27-active-listening-api.md`); the web app reads them when `VITE_API_URL` is set. **Added after (back end):** `GET/POST/DELETE /api/persons/:id/agent/conversations` (+ `/:cid`, `/:cid/messages`), `POST /api/persons/:id/messages/:eventId/confirm|reject` ("Conferir"), `next_appointment` on `insights` and `POST /api/persons/:id/appointments/:appointmentId/notes`. "Resumo para o médico", login and the other rows below are still proposals.

## What the UI shows (inventory)

The UI is the primary description of the product flow. Screens (page "Telas" in the Paper file):

| Group | Screens | What it is |
|---|---|---|
| **Entrada** (desktop and mobile) | Entry with a QR code | "Ninguém fica sozinho no chão." Buttons *Ver painel do cuidador* and *Testar no celular* ("point the camera: the phone becomes Seu José's wristband") |
| **Pulseira** (virtual wristband on a phone) | *Pronta, Gravando, Anotado, Possível queda, Ajuda acionada* | The wristband experience, running in a phone browser for the demo |
| **Visor** (physical display, **135 x 240**) | *Normal, Anotado, Possível queda, Ajuda acionada* | The same states on the M5StickC Plus2 screen, which is 135 x 240 |
| **Painel** (desktop and mobile) | *Alerta ativo*, *Tudo bem* | Caregiver home: how the person is, active alert, "the day of Seu José", agent summary, weekly insights |
| **Alerta** | *Em andamento*, *Resolvido*, mobile | Incident detail: what the wristband sensed, triage, who was already notified |
| **Agente** | Tasks, messages ("recados"), insights, who looks after what, conversations, "ask someone", delete conversation | The family agent |

## The core flow in the UI (this is the product)

1. **The wristband senses a possible fall**: free fall, impact and no movement afterwards.
2. **It asks "Você está bem?"** with a countdown ("X seconds to notify Maria") and two buttons: *Estou bem* and *Preciso de ajuda agora*. The wristband records **15 seconds** of the answer.
3. **AI triage** (labelled "Triagem, não diagnóstico"): transcript plus a result such as *Sem resposta*. If he says he is fine, no false alarm.
4. **Escalation until someone answers**: WhatsApp to the first caregiver (with where the person is) → if no reply in **2 minutes**, an **AI phone call** to the next → then guidance to call the **SAMU 192**.
5. **Resolution**: a caregiver marks *Falso alarme* or *Marcar como resolvido* (for example "Maria confirmed on site that he is fine").

Outside incidents, the UI has the person tap the wristband and **talk** ("o remédio tá acabando"), and the **agent** notes it, notifies the family, creates a **task** and suggests nearby pharmacies. **Push-to-talk was dropped on 2026-11-18 (D10)**. **Update 2026-11-21 (D13): the wristband listens all the time**, so the messages ("recados") come from continuous listening; how is Q21 (Mateus, `05-voice-and-listening.md`).

## Screen → data → API

All paths are **[Proposal]**. WebSocket messages use the endpoints in `19-api-design.md`; REST is for reads and user actions.

| Screen | Needs | API |
|---|---|---|
| **Entrada / QR** | A QR that opens the virtual wristband on a phone: **planned again for the jury (D12)**. A pairing flow is still needed to link the **real wristband** to a person | `POST /api/devices/pair { code }` *[Proposal]* |
| **Painel** (header) | Person name, age, wristband online, battery | `GET /api/persons/:id/overview`; live via `/ws/dashboard` (`heartbeat`, `device_status`) |
| **Painel: active alert card** | Active incident: time, place (phone location or home address, never a room; Q4), "did not answer", escalation steps with status, *Ver detalhes*, *Falso alarme* | `GET /api/persons/:id/incidents?status=open`; `POST /api/incidents/:id/false-alarm`; live `incident_updated` |
| **Painel: "O dia do Seu José"** | A timeline mixing incidents, near-falls, messages and routine events | `GET /api/persons/:id/timeline?date=` |
| **Painel: agent card, tasks, insights** | Last message, tasks needing someone, weekly insights | `GET /api/persons/:id/overview` (summaries) |
| **Painel: *Ligar para o Seu José*** | The person's phone | a `tel:` link from the person's profile (no API call) |
| **Alerta (detail)** | Incident header; **sensor trace** ("O que a pulseira sentiu": phases and times, impact in g); **triage** (question, clip length, transcript, result, explanation); **who was notified** (timeline of steps with status); resolution | `GET /api/incidents/:id`; `POST /api/incidents/:id/resolve { resolution, note }`; audio playback `GET /api/incidents/:id/triage/clip` *[only if audio is kept; see `10-privacy-lgpd-security.md`]* |
| **Alerta: *Ligar para o SAMU 192*** | Nothing | a `tel:192` link |
| **Pulseira / Visor states** | What to show on the wristband | WebSocket commands: `ask_triage { seconds, notify_name }`, `show_help_status { steps }`, `show_message`, `ring`; wristband events and the audio clip: see `24-api-contract-draft.md` (push-to-talk and notes were dropped, D10) |
| **Agente: tasks** ("Precisa de alguém") | Tasks with owner and state; nearby pharmacies | `GET /api/persons/:id/tasks`; `POST /api/tasks/:id/claim` (*Eu cuido disso*); `POST /api/tasks/:id/assign { membership_id }` or `{ group: true }` (*Pedir para alguém*, *Perguntar no grupo*); `POST /api/tasks/:id/reassign`; `POST /api/tasks/:id/done` |
| **Agente: recados** | Messages the person said, by day or week, with category (Saúde, Consulta, Remédio, Sono), what the agent did, status chips | `GET /api/persons/:id/messages?range=day\|week`; `GET .../messages/:eventId` has `confirmation` for held messages; **"Conferir" implemented:** `POST .../messages/:eventId/confirm { caregiver_id, medication_id?, medication_name?, medication_dose? }` and `POST .../reject { caregiver_id }` |
| **Agente: insights da semana** | Findings such as dizziness 3 times, medication running out, routine | `GET /api/persons/:id/insights?week=` (now with `next_appointment`); `POST /api/persons/:id/appointments/:appointmentId/notes { caregiver_id, label, text }` ("levar para a consulta") |
| **Agente: *Quem cuida do quê*** | Caregivers with their open tasks | derived: `GET /api/persons/:id/members` plus tasks |
| **Agente: conversations** | Chat with the agent, history, new, delete | **Implemented:** `GET /api/persons/:id/agent/conversations`; `POST` (new, optional first `text`); `GET .../:cid`; `POST .../:cid/messages`; `DELETE .../:cid` (the agent answers from recorded data only; see `27-active-listening-api.md`). An agent message may carry `blocks` (a `chart`, bars by day); spec: `superpowers/specs/2026-11-27-family-agent-whatsapp-proactive-design.md`. Streaming answers over WebSocket or server-sent events *[Open]* |
| **Agente: confirm buttons** | The agent proposes an action; the caregiver confirms or cancels | **Implemented:** `POST /api/persons/:id/agent/proposals/:proposalId/confirm` and `.../cancel` with `{ caregiver_id }`; 30 minutes, same caregiver only, once (`409 expired_or_taken`) |
| **Agente: consultation notes** | Record what the doctor said, list and delete the notes | **Implemented:** `POST /api/persons/:id/consultations?caregiver_id=..&consent=1` (audio body, text kept only), `GET .../consultations?caregiver_id=..`, `DELETE .../consultations/:cid?caregiver_id=..` |
| **Agente: *Resumo para o médico*** | A summary for the doctor | `POST .../agent/summaries { kind: "doctor", range }` (relates to `06-health-insights-and-reports.md`) |
| **Login / caregiver** | Header shows the logged-in caregiver ("Maria, filha do Seu José") | `POST /api/auth/*`, `GET /api/me` |
| **Caregiver management** (not drawn in the UI) | Add, invite and remove caregivers; escalation order | `GET/POST/PATCH/DELETE /api/persons/:id/members`; `GET/PUT /api/persons/:id/escalation-policy` |

## Who owns which API area

| Area | Owner | Notes |
|---|---|---|
| Devices, incidents, escalation, triage trigger, wristband commands | **Eric** | `21-accounts-caregivers-incidents.md`, `22-fall-and-incident-plan.md` |
| Messages ("recados"), triage speech-to-text and classification, agent, insights, conversations, doctor summary | **Mateus** | Needs audio from Eric's wristband flow |
| Every screen above | **Robério** | Builds from fixtures matching these shapes |
| Auth, accounts, members, pairing | **[Open]** | Not assigned in `14-work-split.md`; propose Eric for pairing and devices, and one person for auth |

## Where the UI and the current work do not match

These must be resolved by the team. Each is also recorded in `11-decisions.md`.

1. **Impact value.** The sample alert shows **"Impacto 3,6 g"**. Our calibrated detector (v2) needs **≥ 7.5 g**, or **≥ 5 g** with free fall, because ordinary taps reached 6.9 g (`03-fall-detection.md`). The numbers in the UI are synthetic. **Resolved (D9):** follow the calibrated detector; the screens will show the real measured values (`24-api-contract-draft.md`).
2. **"Meio segundo de queda livre".** Our rule needs 150 ms of free fall for the medium case. Not a conflict, but the UI text should come from the real recorded values.
3. **"A pulseira perguntou 'Você está bem?'".** The wristband has **no speaker** (passive buzzer only). The question must be **on the screen plus beeps**; the answer by voice goes through the microphone and a button. The virtual wristband on a phone can speak, the physical one cannot.
4. **Cancel window vs triage.** Today's firmware has a 20 s "cancel" countdown. The UI replaces it with **a question plus 15 s of audio and AI triage**, with *Estou bem* / *Preciso de ajuda agora* buttons. The firmware must change (`22-fall-and-incident-plan.md`).
5. **WhatsApp and AI phone calls.** Need providers, accounts and consent from contacts (`04-alarms-and-escalation.md`, Q3).
6. **Room names ("sala", "cozinha", "banheiro").** Dropped: decision Q4 (Eric, 2026-11-23), "no rooms". The UI shows the phone's last location (age and "Ver no mapa" link) or the registered home address (`location.address`, timeline `address`), never a room (`08-location.md`).
7. **Near-fall ("quase-queda") and routine ("saiu da cama").** **Near-falls were dropped (D10).** "Left the bed on time" was never designed or tested and stays **Nice / open** (Q20).
8. **"Agente deixou a detecção de queda mais sensível hoje".** The UI has the agent changing the fall sensitivity. That is a safety-relevant change made by an AI; it needs limits and a log (`22-fall-and-incident-plan.md`).
9. **Listening mode.** *(Update 2026-11-21, D13: always listening, no push-to-talk; the Paper wristband screens must be redrawn.)* The UI shows push-to-talk and a 15 s clip after a fall. **Eric dropped push-to-talk and asked for 30 s recorded from the detection (D10, D11)**; what "24/7" means is Q21. The audio protocol is in `24-api-contract-draft.md`.
10. **Phone as wristband.** *(Update 2026-11-21, D12: the jury tests with the virtual wristband; this item is reversed. Detail in `26-features-and-frontend.md`.)* The UI includes a *virtual wristband* in a phone browser ("Testar no celular" and the *Pulseira* states). **The team decided to use the real wristband** (D8 in `11-decisions.md`), so this part of the UI is **not planned**. The *Visor* screens (the real 135 x 240 display) are the ones to build. Location from a phone, if wanted, comes from a different path (`23-phone-connection.md`).
