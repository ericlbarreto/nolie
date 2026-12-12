# api/

The server: receives events from the wristband and feeds the dashboard. Design and rationale: [`../docs/19-api-design.md`](../docs/19-api-design.md).

| Subfolder | Owner | What |
|---|---|---|
| `alerts/` | Eric | Fall and alarm logic, escalation to the family |
| `voice/` | Mateus | Audio, speech to text, health insights, voice agent |

## What exists

- `GET /health`
- WebSocket: `/ws/device` (wristband events), `/ws/dashboard` (live messages), `/ws/phone` (location)
- The incident core (`src/alerts/incident/`): a state machine turns wristband events into incidents (detected, checked, alarm, confirmed, escalating, acknowledged, resolved, and so on), stored with a timeline and published live to the dashboard.
- A repository (`src/db/`): in-memory by default, MongoDB when `MONGODB_URI` is set. Both pass the same contract tests. Demo data (person, caregivers, policy, device) is loaded at startup and by the seed script.
- Escalation (`src/alerts/escalation/`): a conductor tells one caregiver at a time, waits, and moves on until someone acts, then shows the SAMU 192 guidance (information only). The channels are **simulated**; nothing is really sent. A confirmed incident whose escalation never started is restarted on the next tick.
- Incident routes (all take `Authorization: Bearer <DEMO_TOKEN>` when `DEMO_TOKEN` is set; with it unset they are open and the server logs a warning at startup):
  - `GET /api/persons/:personId/status`
  - `GET /api/persons/:personId/incidents`
  - `GET /api/incidents/:id`
  - `POST /api/incidents/:id/ack`, `POST /api/incidents/:id/resolve`, `POST /api/incidents/:id/false-alarm`
  - `POST /api/dev/incidents/:id/simulate-reply` (only with `DEV_ENDPOINTS=1`)
- `POST` and `GET /api/persons/:personId/location`: the phone's last known location over plain HTTP (for an iPhone Shortcut). If `LOCATION_TOKEN` is set, send `Authorization: Bearer <token>`. A demo-grade secret, not real authentication. See [`../docs/23-phone-connection.md`](../docs/23-phone-connection.md).
- Audio clips after a fall: over `/ws/device` (`audio_start`, binary PCM frames, `audio_end`), then `GET /api/clips/:clipId` and `GET /api/clips/:clipId/audio.wav`. See [`../docs/24-api-contract-draft.md`](../docs/24-api-contract-draft.md).
- A fake wristband for rehearsals: `pnpm --filter @nolie/api fake confirmed --clip-seconds 2`.
- A seed script: `pnpm --filter @nolie/api seed` loads the demo data into the configured database.
- Tests in `test/`: 184 passing (with the MongoDB tests, see below).

- **Active listening** (`src/voice`, [`../docs/27-active-listening-api.md`](../docs/27-active-listening-api.md)): the person speaks, the module records what was said (with the literal quote) and runs the agent's actions. Routes `/api/voice/v1/...` (engine) and `/api/persons/:personId/(messages|tasks|insights|members)` (what the web app reads), the live message `voice_updated` on `/ws/dashboard`, and a development lab: `/voice-lab/real` (a simulated wristband next to the real web app) and `/voice-lab/demo`. **Turns on only when `MONGODB_URI` is set.** Tests: `test/voice/` (they use a real MongoDB, so they run with `MONGO_MEMORY=1`).
- A pretend wristband that listens: `pnpm --filter @nolie/api fake-listener demo --confirm` (see the tool's header for options).

Not built: real authentication. The real phone call (Twilio) and WhatsApp message exist but stay off until configured (see Real channels).

## Environment variables

Read only in `src/config.ts`. An empty value counts as not set.

| Variable | Default | What |
|---|---|---|
| `PORT` | `4000` | Port to listen on |
| `HOST` | `0.0.0.0` | Address to listen on |
| `WEB_ORIGIN` | `http://localhost:3000` | Dashboard origin, for CORS |
| `MONGODB_URI` | unset | MongoDB connection string. Unset = in-memory repository: **data is lost on restart** |
| `DEMO_TOKEN` | unset | Shared secret (at least 8 characters) for the incident routes. Unset = routes are open (local development only; a warning is logged) |
| `LOCATION_TOKEN` | unset | Optional secret (at least 8 characters) for the location routes |
| `CLIPS_DIR` | `data/clips` | Where the 30 s clips are saved (git-ignored) |
| `DEV_ENDPOINTS` | `0` | `1` registers the development-only routes. Never in production |
| `ESCALATION_TIME_SCALE` | `1` | Multiplies every escalation wait; `0.05` makes 120 s last 6 s |
| `PUBLIC_BASE_URL` | unset | Public https address of this server, no trailing slash (Twilio and Meta call it back) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | unset | Real phone call. All three plus `PUBLIC_BASE_URL`, or the call stays simulated |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | unset | Real WhatsApp message. Both, or the message stays simulated |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | unset | Needed for the delivered and read receipts webhook (the token has at least 8 characters) |
| `AGENT_WHATSAPP` | `0` | `1` turns on the family agent on WhatsApp. The gateway starts only with `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and `AGENT_WHATSAPP_ALLOW_TO` (else the server logs "agent whatsapp: off"). To receive messages it also needs `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` (webhook) and the active-listening module (`MONGODB_URI`); without them the server logs a warning naming what is missing |
| `AGENT_WHATSAPP_ALLOW_TO` | empty | Comma list of E.164 numbers the agent may write to. Anything else is refused |
| `WHATSAPP_API_VERSION` | `v21.0` | Graph API version |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | unset | WABA id, used only by `agent-templates --create` |
| `AGENT_PROACTIVE` | `0` | `1` lets the agent start messages (recurring report, stale medicine task, weekly summary) |
| `AGENT_QUIET_START`, `AGENT_QUIET_END` | `22`, `7` | Quiet hours (São Paulo hour); nothing is sent then |
| `AGENT_MAX_NUDGES_PER_DAY` | `3` | Cap per caregiver |
| `AGENT_PROACTIVE_EVERY_S` | `60` | Seconds between engine runs |
| `WEB_PUBLIC_URL` | empty | Public https address of the web app (no trailing slash). The fall WhatsApp then ends with "Ver o alerta: <it>/alerta/<id>". The reply buttons ("Estou indo", "Alarme falso", "Já foi resolvido") go only with the webhook settings (`WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`) and only to a caregiver who wrote to the number in the last 23 h 30; otherwise the template goes. The agent channel is not needed |
| `WHATSAPP_TEMPLATE_FALL`, `WHATSAPP_TEMPLATE_SYMPTOM`, `WHATSAPP_TEMPLATE_WEEKLY` | `queda_detectada`, `sintoma_detectado`, `resumo_semanal` | Names of the approved templates |
| `INTERNAL_TOKEN` | unset | Secret (at least 8 characters) for the internal notification routes. Unset = those routes do not exist |
| `VOICE_ENABLED` | on when `MONGODB_URI` is set | `0` turns the active-listening module off even with a database |
| `DEEPGRAM_API_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`, `APP_SECRET`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` and others | unset | Active listening: speech to text, the language model, text to speech, encryption of saved Google credentials, "Conectar com o Google". The full list with defaults is in `../docs/27-active-listening-api.md` (section 6). Without keys the module runs in a simulated mode |
| `DEMO_PHONE_MARIA`, `DEMO_PHONE_PEDRO`, `DEMO_PHONE_ANA` | fake numbers | Real numbers (international format, `+55...`) for the demo caregivers |

## Run it

From the repository root, once:

```bash
pnpm install
```

```bash
pnpm dev:api
```

The server listens on port 4000 (see the variables above).

```bash
pnpm test
```

The MongoDB tests run only when asked. `MONGO_MEMORY=1` downloads a temporary mongod, with no setup (the first run needs network):

```bash
cd api && MONGO_MEMORY=1 npx vitest run
```

Without it the in-memory repository tests run and the MongoDB ones are skipped.

```bash
pnpm typecheck
```

## Real channels

By default every channel is simulated. A real channel turns on only when its settings are complete (see the table above); the server logs which ones are real at startup.

- **Phone call** (Twilio): the call plays a message in Portuguese and asks the caregiver to press 1. Pressing 1 marks the step answered and acknowledges the incident, which stops the rest of the chain. A call that ends unanswered marks the step failed.
- **WhatsApp message** (Cloud API): a template message with the person, the place and the time. Delivered and read receipts come back to `POST /api/webhooks/whatsapp` and appear in the timeline.
- **WhatsApp message** (Twilio, no Meta account): set `TWILIO_WHATSAPP_FROM` (the sandbox sender from the Twilio console, "Try out WhatsApp") along with the Twilio settings above. The alert goes as free text and delivery receipts come back to `POST /api/webhooks/twilio/whatsapp/status`. In a trial the recipient must first join the sandbox by sending the activation phrase, and free text is allowed only inside the 24 h window after that. If the Meta settings are complete too, Meta wins. The symptom alert and weekly summary still need the Meta templates.
- **Symptom alert and weekly summary**: `POST /api/internal/notifications/symptom` and `POST /api/internal/notifications/weekly-summary`, with `Authorization: Bearer <INTERNAL_TOKEN>`. They go to caregivers who list WhatsApp as a channel.
- Twilio and Meta call back to `PUBLIC_BASE_URL`, so the server needs a public https address (for a demo, a tunnel such as ngrok). Every webhook checks the provider's signature.
- Copy `api/.env.example` (every variable, no values) to `api/.env.real` (git-ignored by `.env.*`), fill it in and load them with `set -a; source api/.env.real; set +a`. Never commit tokens.

- **Family agent on WhatsApp** (`AGENT_WHATSAPP=1`): a caregiver's text or voice note gets an answer from the same agent as the web chat, in the same conversation. Details: [`../docs/27-active-listening-api.md`](../docs/27-active-listening-api.md), section 13.
- **Proactive agent** (`AGENT_PROACTIVE=1`): the agent posts facts-only nudges (the same pain 3 or more times in 7 days, a medicine task open for 24 h or more, the Sunday 18:00 summary) into the caregiver's "Novidades do agente" conversation, and to WhatsApp for caregivers who opted in (default off; free text inside the 24 h window, else the template `agente_novidade`). Never in quiet hours (22:00 to 07:00 São Paulo), at most 3 a day per caregiver, once per fact. Preferences: `GET` and `PUT /api/persons/:personId/agent/preferences` (`{"caregiver_id": "cg_1", "whatsapp": true}`). Deviations from the spec: "appointment ahead" is left to the existing voice policy and "after an incident" is deferred. Details: [`../docs/27-active-listening-api.md`](../docs/27-active-listening-api.md), section 13.

- **Clarification by conversation**: a held medicine message is asked of the first checker with WhatsApp consent and the WhatsApp preference on, one question at a time, free text inside the 24 h window or the template `agente_pergunta` (create it with `agent-templates --create`, then wait for approval). The question expires after 24 h or when the message is resolved elsewhere; a number or name reply resolves it through the same code as the one-time link, which stays as the fallback. The worker runs it every 60 s whenever a WhatsApp gateway exists.
- **Confirmable actions**: the agent proposes (`propose_create_task`, `propose_claim_task`, `propose_task_done`) and nothing runs until the same caregiver confirms, once, within 30 minutes: "sim" or "não" on WhatsApp (only for the proposal just shown in that conversation), or `POST /api/persons/:personId/agent/proposals/:proposalId/confirm|cancel` with `{"caregiver_id": "cg_1"}`.
- **Consultation notes**: "consulta" or "consulta: ..." on WhatsApp, then a voice note within 30 minutes (the agent asks about consent first); or `POST /api/persons/:personId/consultations?caregiver_id=cg_1&consent=1` with the audio as the body (up to 25 MB). Only the text is kept, never the audio. `GET` (list) and `DELETE .../:cid` take `?caregiver_id=`. The tool `consultation_notes` quotes at most 1500 characters per answer. Seven read tools and three propose tools in all. Details: [`../docs/27-active-listening-api.md`](../docs/27-active-listening-api.md), section 13.

### Check the WhatsApp channel by hand

Dry run (reads the sender number from Meta, sends nothing; without credentials it says so and exits 0):

```bash
set -a; source api/.env.real; set +a
pnpm --filter @nolie/api agent-whatsapp-check
```

To send ONE test message (prefix `[TESTE]`, allow-list of `TEST_TO` alone, cap of one), put the number in `TEST_TO` and add `--send`. This messages a real phone:

```bash
TEST_TO=+5511999999999 pnpm --filter @nolie/api agent-whatsapp-check --send
```

Exit codes: 0 ok, 1 a check or the send failed, 2 `--send` without `TEST_TO`. Then start the API with `AGENT_WHATSAPP=1` and `AGENT_WHATSAPP_ALLOW_TO=<the same number>` behind the tunnel and answer from that phone.

### Check the proactive agent by hand

Both tools are dry runs by default and make no request without a flag.

```bash
pnpm --filter @nolie/api agent-templates                  # prints the template payload
pnpm --filter @nolie/api agent-templates --create         # creates it at Meta (needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID); then wait for approval
pnpm --filter @nolie/api agent-nudge-check --now 2026-11-23T15:00:00Z          # what would be said for a synthetic week, and the policy decision
TEST_TO=+5511999999999 pnpm --filter @nolie/api agent-nudge-check --send       # sends the first text to that one phone, prefix [TESTE]
```

Exit codes: 0 ok, 1 Meta refused or the send failed, 2 `--create` or `--send` without credentials (or without `TEST_TO`).

Step by step: [`../docs/superpowers/plans/2026-11-21-p7-real-channels.md`](../docs/superpowers/plans/2026-11-21-p7-real-channels.md), Task 8.

## Escalation demo

The escalation runs on a timer. For a rehearsal, shrink the waits and turn on the development reply route:

```bash
DEV_ENDPOINTS=1 ESCALATION_TIME_SCALE=0.05 pnpm dev:api
```

The development reply route is unauthenticated, so `DEV_ENDPOINTS` must never be enabled in production.

In another terminal send a fall that nobody cancels, and watch the incident:

```bash
pnpm --filter @nolie/api fake confirmed --clip-seconds 2
curl -s http://127.0.0.1:4000/api/persons/person_seu_jose/incidents
```

With `ESCALATION_TIME_SCALE=0.05` the WhatsApp step is sent at once, the call to Pedro about 6 s later, and the SAMU 192 guidance about 12 s after that. To make a caregiver answer (which stops the rest), use the incident `id` from the JSON:

```bash
curl -s -X POST http://127.0.0.1:4000/api/dev/incidents/<id>/simulate-reply -H 'content-type: application/json' -d '{"caregiver_id":"cg_pedro"}'
```

Nothing is really sent: the channels are simulated (`src/alerts/escalation/adapters/simulated.ts`).

## Notes

- `pnpm install` may print `ERR_PNPM_IGNORED_BUILDS` for `esbuild`. pnpm blocks install scripts by default. The tools (`tsx`, `vitest`) work without it, so **do not approve it unless something breaks**.
- The message shapes come from [`../shared`](../shared/README.md) and are **drafts**.
