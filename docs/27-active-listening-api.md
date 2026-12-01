# 27. Active listening API (`api/src/voice`)

> Status: **[Decision]** for the placement and the architecture (Mateus, 2026-11-22, option B below); the module is **built and tested locally, not merged**. Last updated: 2026-11-22. Owner: Mateus.
> Scope reminder (Mateus, 2026-11-19): listening **by window**, saving what was said (with the literal quote), and **automatic actions**. No "possible cause", no diagnosis, no stored audio. Falls and incidents belong to Eric (`22-fall-and-incident-plan.md`).

## 1. What it does

The person speaks to the wristband. The module turns each phrase into **what was said** (a typed event with the literal quote) and **what to do about it** (a plan of actions the agent chooses among the tools that are available). The family sees the result on the Agente screen.

| The person says | Recorded as | The agent does |
|---|---|---|
| "O remédio da pressão tá acabando" | `medication_out` | Searches prices on the web and pharmacies nearby, creates a task "Comprar ...", warns the family on WhatsApp |
| "Esqueci de tomar o remédio" | `medication_missed` | Warns the family (never advises a dose) |
| "O doutor pediu exame de sangue" (no day and hour) | `exam_to_schedule` | Task + reminder tomorrow 9h + warns the family |
| "Preciso marcar um exame de sangue amanhã às 9h" (day **and** hour) | `exam_to_schedule` with a time | Goes to the agenda: Nolie agenda (`.ics`) and Google Agenda if connected (title "Exame - <name>", time only), warns the family. No "to schedule" task or reminder, because it is already scheduled. Without an hour ("amanhã" only) it stays a task and a reminder: nobody invents a time |
| "Minha consulta ficou pra quinta às três" | `appointment` | Nolie agenda (`.ics`), Google Agenda if connected, warns the family; the day before, sends what he said since the last appointment |
| "Esqueci de marcar meu médico" | `appointment_to_schedule` | Task + reminder; asks the registered doctor for a time **only after a caregiver confirms** |
| "Tô meio tonto", "dor no joelho", "tosse" | `symptom`, `pain`, `cough` | Only records (feeds the weekly summary) |
| "Socorro, caí" / chest pain | `urgent` | Only records one `urgent` event. **No action runs** (the incident side handles falls) |
| "Faltou o remédio" (ambiguous) | `medication_out` held | Asks the caregivers "Qual remédio é?" with a link; nothing else runs until a caregiver answers |
| "Preciso comprar Novalgina" (a name, not in the registry) | `medication_out` | Not held: the spoken name is searched on the web as it is (`medication_source: spoken`), then task and family notice. The registry only holds everyday medicines and what he calls them ("o da pressão") |

Rules the code guarantees (all tested): every quote exists in the transcript; no cause, diagnosis, "normal" or advice; price search receives only drug, dose and city; prices only with a verified link, source and time; nothing is bought; the audio is never stored; a message to a third party (a doctor) needs the caregiver's confirmation by default; an unregistered or ambiguous medicine is held for a caregiver.

## 2. How it works

```mermaid
sequenceDiagram
  participant W as Wristband / lab / fake listener
  participant A as API (Fastify)
  participant DB as MongoDB (voice_* collections)
  participant K as Worker (same process)
  participant L as Live (/ws/dashboard)
  participant UI as web /agente
  W->>A: phrase (text, or audio -> speech to text)
  A->>DB: save the phrase (status pending)
  A-->>W: 202 (answers at once)
  loop every 300 ms
    K->>DB: claim the next phrase (atomic)
  end
  K->>K: 1 extract what was said (Claude, rules as fallback)
  K->>K: 2 plan the steps (agent picks among the available tools; code validates)
  K->>DB: save event + planned actions (run in 10 s)
  K-->>L: voice_updated
  L-->>UI: refetch messages, tasks
  Note over W,K: 10 s correction window: "Certo" runs now, "Corrigir" cancels
  loop every 1 s
    K->>DB: claim due actions (atomic)
  end
  K->>K: 3 execute: prices/pharmacies, task, calendar, Google, WhatsApp (last)
  K-->>L: voice_updated
```

Key points:
- **Two phases**: receiving a phrase is instant (`202`); analysing and acting happen in the worker. The synchronous mode (`mode` omitted) still exists for compatibility.
- **Queue = MongoDB**, no Redis or BullMQ. Work is claimed with a conditional `updateOne` (`pending` to `running`), so the API and any number of workers never run the same action twice. Items stuck in `running` for more than `STUCK_AFTER_S` (120 s) go back to the queue.
- **Worker modes**: embedded in the API process (default). `WORKER=external` makes the API only enqueue, and `startWorker` (`src/voice/worker.ts`) can run in another process, but **no separate start script exists in this repo yet** (the stand-alone project had one; it was verified there with two processes).
- **Time policies** (worker, every 30 s, fixed rules, no health interpretation): a caregiver who did not answer in `CHECK_REMINDER_MIN` (30) minutes triggers a reminder to the checkers; an appointment within `EVE_HOURS` (24) sends the family the checklist.
- **Agent planner**: Claude (Haiku) chooses steps among the tools available for that person; the **code validates** the plan (order, mandatory family notice for medication, safety policy, and **the Google event is always added when something goes to the Nolie agenda and Google is connected**: the model cannot skip it). If the model fails, a fixed rule plan runs. Urgent and pain phrases never call the agent.

## 3. Where it lives (decision)

**[Decision, Mateus 2026-11-22] Option B: a module inside the existing API**, in `api/src/voice/`, mounted by `buildApp`.

| Option | Verdict | Why |
|---|---|---|
| A. A separate service (own folder and port) | Rejected | The event bus is in memory, so `/ws/dashboard` would not see its events; two processes, two database connections, double CORS and auth, one more deploy |
| **B. A module in the API (`api/src/voice`)** | **Chosen** | Reuses the `Repository` (people and caregivers), the bus and `/ws/dashboard` (live updates), CORS and the demo token; one command starts everything; follows the layout of `alerts/` and `triage/` |
| C. Only `api/voice/` outside `src/` | Rejected | `api/voice/` is outside the TypeScript build (`include: src, test, tools`) |

The engine stays behind small interfaces (people and caregivers: `PeopleDirectory`; live: `notify`; messages: `Notifier`; providers), so it can be extracted into its own process later without a rewrite.

### Layout

```
api/src/voice/
  index.ts           registerVoice(): the entry point used by buildApp
  routes.ts          engine routes under /api/voice
  person-routes.ts   routes the web app reads: /api/persons/:id/(messages|tasks|insights|members)
  directory.ts       people and caregivers from the incident Repository (one source of truth)
  store.ts           MongoDB access (voice_* collections); shares the API's connection (mongoose)
  ingest.ts          receive phrase, analyse, plan (two phases)
  engine.ts          planActions, execute, confirm/reject, family and caregiver messages
  planner.ts tools.ts  the agent and the tools it may use; the safety policy
  extract/           what was said: Claude (llm.ts) with fixed rules as fallback (rules.ts)
  datetime.ts text.ts  dates in America/Sao_Paulo; medication nicknames
  providers.ts       speech to text (Deepgram, ElevenLabs, OpenAI), text to speech, price and pharmacy ports
  prices-web.ts osm.ts  price search by web search (Anthropic); pharmacies from OpenStreetMap
  google.ts google-oauth.ts google-config.ts secrets.ts   Google Agenda: OAuth and service account; AES-256-GCM
  policies.ts worker.ts   time policies and the worker loops
  summary.ts ics.ts       weekly summary, appointment checklist, .ics
  lab.ts seed.ts config.ts paths.ts
api/voice/lab/       static pages of the development lab (the simulated wristband and a caregiver panel)
api/tools/fake-listener.ts   a pretend wristband that "hears" phrases
api/test/voice/      the module's tests
shared/src/voice.ts  the `voice_updated` live message
```

### What was touched outside the module (all small and additive)

| File | Change |
|---|---|
| `api/src/app.ts` | optional `voice` option; CORS now allows `PUT` and `DELETE` (the default allowed only GET, HEAD and POST, which also blocked the policy `PUT` from the web app) |
| `api/src/server.ts` | starts the module when `MONGODB_URI` is set |
| `api/src/config.ts` | `voice` settings and `voiceEnabled`; `VOICE_ENABLED` |
| `shared/src/live.ts`, `index.ts`, `voice.ts` | new live message `voice_updated` |
| `api/package.json` | script `fake-listener` |
| `web/` | `lib/api.ts`, `features/agente/live.ts`; `state.ts`, `recados.tsx`, `insights.tsx`, `routes/agente.tsx` read the server's data when `VITE_API_URL` is set |

No new dependency was added.

## 4. Data

All collections start with `voice_` so they never collide with the incident collections: `voice_utterances` (the phrase and its analysis status), `voice_events` (what was said, with the literal quote), `voice_actions` (the plan and results; unique idempotency key `event:kind`), `voice_todos`, `voice_appointments`, `voice_reminders`, `voice_medications`, `voice_elders` (per-person settings: doctors, autonomy, address, calendar), `voice_outbox` (message previews), `voice_integrations` (Google), `voice_oauth_states`, `voice_profiles`, `voice_geo_cache`.

- The module needs **MongoDB** (`MONGODB_URI`). It reuses the API's mongoose connection (`mongoose.connection.db`), so it shares the driver and the database. Without `MONGODB_URI` it does not start (the log says so) and the API behaves as before.
- **People and caregivers are not copied.** `directory.ts` reads `listMemberships`, `getCaregiver` and the escalation policy from the incident `Repository`. A caregiver is messaged only if they listed `whatsapp_message` (the same consent the fall alert uses); they are "asked first" (a checker) if they are not a viewer too. The order follows the escalation policy.
- Dates are ISO UTC in the database; São Paulo time (UTC-3, fixed) is used to understand "quinta às três" and to show times.
- The audio is **never persisted**. Only text and events are stored.

## 5. HTTP routes

Everything under `/api/voice` and `/api/persons/...` needs `Authorization: Bearer <DEMO_TOKEN>` when `DEMO_TOKEN` is set (as the incident routes do). Public ones: `GET /api/voice/health`, the caregiver link pages and decisions (`/api/voice/c/:token`, `/api/voice/v1/check/:token/...`, each with its own one-time token) and the Google redirect (`/api/voice/oauth/google/callback`, protected by a single-use `state`).

### What the web app reads (`/api/persons/:personId/...`, as in `20-ui-to-api-map.md`)

| Route | Returns |
|---|---|
| `GET messages?range=day\|week&sort=recent\|importance&limit=N` | The "recados": `{id, at, quote, category, status, action, task_id, steps, urgent, importance, needs_caregiver, prices, google_event, agenda}`, plus `total` and `counts` (before the limit). **`importance`** is decided by the server, not by the screen: `{level, label}` with 3 = emergency, 2 = waits for a caregiver or failed, 1 = the agent is working on it, 0 = ordinary. `sort=importance&limit=3` is what the home shows (most important first, then the newest); the list page uses no limit. Category is one of Remédio, Consulta, Saúde. `status`: recorded, waiting (needs a caregiver), working, done, failed, rejected. **Proof of what the agent did**: `prices` (the offers found), `google_event.link` (the event in Google Agenda), `agenda.ics` (the Nolie agenda file) |
| `GET messages/:eventId` | **One message in full**: the transcript, what was understood (medicine and dose, exam, day and hour, body part, symptom), and the plan: the source (`agent` or `rules`), the system's notes and, for each step, its **reason**, status, a one-line summary of what it did, a link (Google event, `.ics`) and the error in Portuguese when it failed. The one-time caregiver link is never included |
| `GET tasks?status=open\|done\|all&sort=importance&limit=N` | "Precisa de alguém": title, category, the literal quote, the nearest pharmacy (`place`), **`pharmacies`** (every pharmacy found near the home, nearest first: name, address, distance, opening hours, route link and `lat`/`lon` when the source had coordinates) and **`home`** (`{lat, lon}` the distances were measured from, or `null`), so the panel can draw the map, **`prices`** (see below), owner (none / person / group), done, `event_id` (its message) and **`importance`** (3 nobody has it, 2 asked in the group, 1 someone is on it, 0 done). `total` and `counts {open, nobody, in_group, in_progress, done}` come before the limit |
| `GET tasks/:taskId` | One task with its source message in full (`source`) |
| `POST tasks/:taskId/claim` `{caregiver_id}` | "Eu cuido disso" |
| `POST tasks/:taskId/assign` `{caregiver_id}` | "Pedir para alguém" / pass to someone |
| `POST tasks/:taskId/ask-group` | "Perguntar no grupo" |
| `POST tasks/:taskId/done` `{caregiver_id}` | "Marcar como feito" |
| `GET insights?end=YYYY-MM-DD` | The week: counts by type, symptoms, pain by body part, highlights. Facts only. Also `next_appointment`: `null`, or `{id, starts_at, label, place, noted}` for the first appointment still ahead (`label` = São Paulo weekday and hour, "quinta, 15h" or "quinta, 15h30"; `place` is `null` until a place is recorded; `noted` = labels of the insights already brought to it) |
| `POST appointments/:appointmentId/notes` `{caregiver_id, label, text}` | "Levar para a consulta": stores one insight on the appointment, **once per label** (the same label again changes nothing). Answers `{ok: true, noted: string[]}`. `404 appointment_not_found`, `400 unknown_caregiver`. The note appears in `GET /api/voice/v1/appointments/:id/checklist` as "Anotação de <name>: <text>" |
| `POST messages/:eventId/confirm` `{caregiver_id, medication_id?, medication_name?, medication_dose?}` | "Conferir" in the panel: the same effect as the WhatsApp link. Releases the held actions of the message. A held medication message needs a medicine (`medication_id` from the registry, or `medication_name` typed with an optional dose), else `400 medication_required` and nothing runs. Answers `{ok: true}`. `404 message_not_found`, `409 not_waiting` (not held, or already answered), `400 unknown_caregiver` |
| `POST messages/:eventId/reject` `{caregiver_id}` | "Corrigir": cancels the held actions, the message becomes `rejected`. Same errors, minus the medicine |
| `GET agent/conversations` | `{items: ConversationSummary[]}`, newest activity first |
| `POST agent/conversations` `{caregiver_id, text?}` | Starts a conversation; with `text` the agent answers at once. Answers a `Conversation` |
| `GET agent/conversations/:cid` | One `Conversation` |
| `POST agent/conversations/:cid/messages` `{caregiver_id, text}` | Adds the question and the agent's answer; answers the `Conversation`. `text` is 1 to 1000 characters (`400 invalid_request`) |
| `DELETE agent/conversations/:cid` | `{ok: true}` |
| `GET members` | Who looks after what, from the caregivers |
| `GET caregivers/:caregiverId/profile` | The caregiver's profile: `{name, email, phone, label, relation, person}` |
| `PUT caregivers/:caregiverId/profile` `{name?, email?, phone?, label?}` | Edits it (the settings page `/config/:userId`). **Name and phone are written to the incident `Repository`**, so the fall alerts use the same ones; the label is the relation ("filha"); the e-mail is kept by this module (`voice_profiles`). The phone is validated (it is where the family messages go); an empty e-mail removes it; unknown fields and invalid values are refused with `400` |

`GET messages/:eventId` also has **`related`** and **`related_count_7d`** ("Já apareceu antes" on a Saúde recado): up to 3 earlier messages `{id, at, quote}` of the same person in the 30 days before it, newest first, with the same normalized `symptom` or `body_part` (a cough matches a cough); rejected and still-held messages are left out. `related_count_7d` counts the times in the 7 days up to this message, this one included ("3ª vez em 7 dias"). Matching is `api/src/voice/related.ts`; it restates dates and phrases, nothing more.

`GET messages/:eventId` also has **`confirmation`**: `null` when nothing waits for a caregiver, else `{kind: "simple" | "medication", suggested: string | null, medication_options: [{id, name, dose}]}`. `medication` means the medicine is missing (the person's own words are in `suggested`); `simple` only needs a yes or a correction.

Conversations: `ConversationSummary = {id, title, created_at, updated_at, caregiver_id, caregiver_name, preview}`; `Conversation` = the same minus `preview`, plus `messages: [{id, from: "user" | "agent", at, text?, paragraphs?}]` (the caregiver's `text`, the agent's `paragraphs`, 1 to 3). `title` is the first question clipped to 40 characters (ending "…"), or "Nova conversa" until there is one. `404 conversation_not_found`, `400 unknown_caregiver`. The agent answers **only from what was recorded** in the last 7 days (what he said, open tasks, the week text, the coming appointments). With `ANTHROPIC_API_KEY` set the answer comes from Claude (15 s timeout, told to answer only from the data, never to diagnose, judge or advise on medicine or dose); with no key, or when the call fails, times out or comes back empty, the **rules answer** is used and the route still answers `200`. The rules answer quotes him literally and says "Nada registrado sobre isso nos últimos 7 dias." when there is nothing. These routes sit behind the same bearer guard as the others.

`prices` is `{source, found_at, offers: [{store, price_brl, url}], pharmacies: [...up to 3], pharmacies_source}`. `source` is `web` when the offers were found by a web search just now (every offer has a link that was checked against the search results) and `demo_recorded` when they are a recorded **example**; the screen labels the second one "de EXEMPLO (não são reais)". The screen also says "podem mudar" and "nada foi comprado".

### The engine (`/api/voice/v1/...`)

`POST ingest/text` (`?mode=async` answers `202`), `POST ingest/audio` (the audio is the **request body**, `Content-Type: audio/*`, other fields in the query string; no multipart plugin), `GET utterances/:id`, `GET elders/:id/(events|actions|medications|contacts|appointments|todos|reminders|outbox|weekly-summary|dashboard|doctors)`, `POST events/:id/(confirm|reject)`, `POST actions/:id/(retry|cancel)`, `GET appointments/:id/checklist`, `GET appointments/:id.ics`, `PUT elders/:id/settings`, the Google routes (`elders/:id/integrations/google`, `.../test`, `.../oauth/start`), `POST dev/reset` and `POST tts` (development only).

**Real WhatsApp (family messages).** By default they stay simulated (outbox, `provider_id: mock`). Real sending goes **only through the WhatsApp Cloud API (Meta)** and needs **two** things: `WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID`, and `VOICE_WHATSAPP_ALLOW`, a comma-separated list of the numbers that may receive (`src/voice/whatsapp-notifier.ts`). A number that is not listed is refused in code, there is a limit of 20 messages per process, `VOICE_WHATSAPP_PREFIX` (for example `[TESTE]`) goes before every text, and secrets and phone numbers are never logged. The startup log says `active listening WhatsApp: REAL (Meta)` or `simulated`. Meta delivers **free text only inside the 24 h window** that opens when the person writes to the business number (outside it, only an approved template). Twilio was tried on 2026-11-27 and dropped: a trial account answers `21654 ContentSid Required` to a plain `Body` and cannot create templates (`20003`). Test tool: `api/tools/whatsapp-test.ts` (dry run by default; `--send` sends two real messages to one number).

**What the family message says.** It says what the agent **understood** ("Seu José tem consulta com cardiologista quarta-feira, 02/12 às 15h"), not his literal words, which stay stored with the event and shown on the screen. The only WhatsApp message that keeps "Ele disse: ..." is the one that asks a caregiver to check (low confidence or an unnamed medicine), because there the literal phrase is what lets the caregiver judge whether it was understood right. The kind of doctor (`specialty`, for example cardiologista or dentista) is extracted only when he said it, by the model and by the rules fallback, and is never invented.

**Message layout.** The WhatsApp messages are built from blocks (`wa-text.ts`): a header in bold with one emoji, what he said, what the agent found, what was done, with one blank line between blocks, WhatsApp bold (`*...*`) and italic (`_..._`), a numbered list of prices with the price in bold and every link alone on its own line, the full date of an appointment ("quarta-feira, 02/12 às 15h") and no link to `localhost` (it does not open on a phone). Text that comes from a person or a store goes through `plain()` so a `*` or `_` in it cannot break the formatting. `api/tools/preview-messages.ts` prints the messages with sample data (nothing is created) and, with `--send`, sends the two family messages to one number.

**Transcript quality.** Deepgram nova-3 (pt-BR) writes "quarta feira" as **"quartafeira"** even on clean audio, and key terms did not change it, so every transcript goes through `normalizeTranscript` (`text.ts`: "quartafeira", "quarta feira", "Quarta - feira" become "quarta-feira"; only the five "-feira" days). The days of the week and a few appointment words are also sent as key terms (`SPEECH_VOCAB`, first in the list because the recogniser takes only the first terms). To choose a recogniser with real speech, `STT_COMPARE=1` (development) sends each audio also to the other recogniser and logs both **texts** (`stt compare: deepgram="..." | elevenlabs="..."`); the audio is still never kept. `api/tools/stt-compare.ts` runs the same WAV files through nova-3, nova-3 with terms, nova-2 and ElevenLabs Scribe. First numbers (4 synthetic phrases with the wristband's noise, so not real speech): Scribe wrote the days right, turned "três da tarde" into "15h" and got "remédio da pressão" where nova-3 heard "remédios da piscina"; nova-2 was worse.

**Family, medicines and doctors (settings).** `GET/POST/PUT/DELETE /api/persons/:personId/{family,medications,doctors}` (`family-routes.ts`, `person-routes.ts`; `PUT`/`DELETE` take the item id after the path). Doctors have a name, a specialty from a fixed list (`SPECIALTIES` in `extract/rules.ts`) and a phone (the web no longer shows them, and no plan messages a doctor: `message_doctor` is retired); medicines a name, a dose and a purpose ("para que serve"). Refusals: `409 cannot_remove_owner`, `last_whatsapp`, `last_step`, `phone_in_use` (family) and `409 medication_exists` (same name). Writes to the family and to `PUT /escalation-policy` share one lock per person. `PUT /escalation-policy` refuses `phone_call` for someone without consent to automated calls. Removing a member drops their steps and unassigns their open tasks.

**Registered medicine in speech.** A phrase is matched to a registered medicine by its name, its alias or its **purpose** (with a few synonyms, `PURPOSE_SYNONYMS` in `text.ts`). It only counts right after a medicine word or "o da"/"do", and only from words the person actually said. Two matches: the message is held for a caregiver. One match: it fills the registered medicine and the price search runs.

**Seed.** The seed no longer brings back removed members or deleted medicines. `DEMO_PHONE_*` only replaces the fake seed phone. A `whatsapp_call` channel is converted (to a phone call or WhatsApp) and never leaves the alert order empty.

**Retry.** A step that failed shows "Tentar de novo" on the recado detail page (`POST /api/persons/:personId/messages/:eventId/steps/:actionId/retry`, `409` if the step did not fail). For the Nolie agenda and Google Agenda steps the day and hour are **read again from the phrase** when the event has none, so a failure that came from the date reader (for example "Não consegui entender o dia e a hora") is fixed by the retry once the reader is fixed; if the plan had no Google step because the date was unknown, it is added then. The date reader accepts "quartafeira"/"quarta feira" and an hour spoken as "quatro horas da tarde" (a length of time such as "daqui a duas horas" is not an hour).

**Home address.** The address of the person is kept in one place and edited in Configurações > Endereço (`web/src/features/settings/home-form.tsx`). `GET/PUT /api/persons/:personId/home` (`address` = street, number, neighbourhood; `city`; optional `state` = 2 letters and `postal_code` = 8 digits, saved as `00000-000`). It is stored with the person's settings (`voice_elders`: used to look for pharmacies near the house) and also written to the incident side as the registered address (what a fall report shows), so the two never disagree. The message text says only "Farmácias perto:" (the map provider is not named to the family).

**Confirming on the screen.** A held message (low confidence below `MIN_CONFIDENCE` 0.7, no medicine name such as "o remédio branco", or an ambiguous registry match) shows a "Confirme o que o agente entendeu" card on the recado detail page (`web/src/features/agente/confirm-card.tsx`): the literal phrase, what was understood, what will run, and two buttons. `POST /api/persons/:personId/messages/:eventId/confirm` (body `{medication_name?, medication_dose?}`; a medicine with no name needs one, or the suggested one) runs it; `POST .../reject` cancels it. Both answer `409` if already answered. It is the same decision as the WhatsApp link (`/c/:token`), which stays.

`GET elders/:id/utterances?limit=` (newest first, max 100) returns every phrase heard with its transcript, status, ack and event count, **including phrases that produced no event**. The lab page `/voice-lab/transcripts` polls it every 1.5 s to show what the wristband's microphone is getting transcribed (a filter shows only `source=band`).

### Live

When something a caregiver can see changes (a phrase analysed, an action finished, an event confirmed or rejected, a task taken), `/ws/dashboard` pushes `{"type":"voice_updated","person_id":"..."}`, at most every 250 ms per person. It carries no data on purpose: the web app refetches what it shows.

## 6. Providers and configuration

All providers are behind interfaces. Without a key everything still runs in a simulated mode (the speech provider becomes a mock, prices and pharmacies become recorded examples, the planner becomes fixed rules).

| Function | Used | Alternatives |
|---|---|---|
| Speech to text | Deepgram `nova-3`, pt-BR, no `smart_format` (it turned "quinta" into "5º"), with the registered medicine names as hints | ElevenLabs Scribe, OpenAI |
| Extraction and planning | Claude Haiku (`LLM_MODEL`, `PLANNER_MODEL`); fixed rules as fallback | `EXTRACTOR=rules`, `PLANNER=rules` |
| Prices | Anthropic `web_search`; only offers with a verified link | `PRICE_SEARCH=demo`; Gemini only by choice (its links cannot be verified) |
| Pharmacies | OpenStreetMap: Nominatim (cached) and Overpass (3 mirrors) | `OSM=0` |
| Calendar | Google Agenda by OAuth ("Conectar com o Google": the person signs in; the app creates its own calendar "Nolie – <name>" with the minimal scope `calendar.app.created`) or by a service account | none: the step does not exist for the agent |
| Messages to the family | **Simulated** (a preview in the outbox). A real send needs approved WhatsApp templates (see 8) | the incident `Notifier` |
| Voice answer | ElevenLabs text to speech (the lab only) | none |

Environment variables read by `src/voice/config.ts` (called from `src/config.ts`): `VOICE_ENABLED`, `STT_PROVIDER`, `STT_MODEL`, `DEEPGRAM_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `EXTRACTOR`, `PLANNER`, `LLM_MODEL`, `PLANNER_MODEL`, `PRICE_SEARCH`, `PRICE_MODEL`, `GEMINI_MODEL`, `PRICE_TIMEOUT_S`, `OSM`, `COMMIT_WINDOW_S` (10), `MIN_CONFIDENCE` (0.7), `WORKER` (`embedded`|`external`), `CHECK_REMINDER_MIN` (30), `EVE_HOURS` (24), `STUCK_AFTER_S` (120), `APP_SECRET`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_CALENDAR_ID`, `DEV_ENDPOINTS` (also enables the lab). `PUBLIC_BASE_URL` (or `http://localhost:<PORT>`) is the base of the links in messages and of the Google redirect: `<base>/api/voice/oauth/google/callback` must be registered in the Google Cloud OAuth client.

Keys live only in git-ignored files (`api/.env.*`), never in the repository.

## 7. Security and privacy

- Audio is not stored; speech to text receives the audio and returns text. Only fictional or team data in tests and demos (`10-privacy-lgpd-security.md`).
- Credentials for Google are encrypted (AES-256-GCM) with `APP_SECRET`, never returned by any route; only the OAuth refresh token is kept. Changing `APP_SECRET` invalidates saved connections.
- The OAuth flow uses PKCE and a single-use `state` (10 minutes); `return_to` accepts only local paths or the web app's origin.
- The event written to Google Calendar carries **only a title and a time** ("Consulta - Seu José"), never a symptom, a medicine or a quote.
- The price search receives only the drug, dose and city, never the person's name.
- The agent cannot send to a third party without the caregiver's confirmation (default), cannot buy or pay, and never calls the model for emergencies.

## 8. Known limits (honest)

- **WhatsApp is simulated.** Real sends need approved templates (the incident side has `queda_detectada`, `sintoma_detectado`, `resumo_semanal`); the module's messages (medicine warning, "Qual remédio é?", appointment, eve-of-appointment) need new templates. Until then the preview is shown.
- The categories "Pedido" and "Sono" are not produced.
- The demo seed (`seedDemoData`) runs on every start and **restores** the demo caregivers' name, phone and relation; the e-mail stays. With real data (no seed) edits persist.
- Task owners, "Feito por" and the lists of people use the server's caregiver ids and names (`/members`, task `owner.name`, `done.name`); the screen has no fixed list of people when the API is on.
- `POST /api/voice/v1/elders/:id/contacts` writes to a collection that is not used when the incident Repository provides the caregivers.
- Not tested: speech of an elderly person, the Plus2 microphone with a real voice (the bench with a Mac speaker gave poor transcripts), real WhatsApp, the agent against a larger test set, Google OAuth with the real Google from the Nolie project (it was tested end to end with a simulated Google, and the service-account path was verified live).
- **Gaps against the original PRD v2** (audit of 2026-11-22; each was checked in the code or live): (1) **R12, no repeated action**: the same medicine said three times creates three purchase tasks (the idempotency key is per event, not per medicine per day); (2) **no automatic Sunday weekly summary** (it is only available on request); (3) **no "precisa de receita" warning** for controlled medicines (for example clonazepam); (4) **a failed send is not retried automatically once** (there is a manual retry); (5) the family message carries the search time but **not the time he spoke**; (6) the real `/pulseira` screen does not send speech to the API yet; the physical wristband does (button B, `firmware/wristband/README.md`, stage 3) but its microphone quality is not validated with a real voice (only the lab and the `fake-listener` were checked end to end); (7) WhatsApp is a preview (see above). Met and checked: R1 to R5, R8 to R11, the "Corrigir runs nothing" rule, no diagnosis words in the summary (automated test), no audio stored by this module, and a 24-phrase extraction check with the real model: 24 right, **0 wrong actions** (clean typed text, not real elderly speech).
- **Scale** (analysis of 2026-11-22, not measured at volume): the first limits are the external providers (rate limits and cost: one speech call and one or two model calls per phrase, the price search is the slowest) and the public Nominatim and Overpass mirrors, which are not for production. The worker has no global cap on concurrent model calls and no back-off. Polling the queue costs a few queries per second per worker. Fine for the demo and a small pilot; beyond that, add a concurrency cap, a back-off and a queue broker.

## 9. How to see that it really searched, and that the appointment reached Google

- **Prices**: say "O remédio da pressão tá acabando" (lab or `fake-listener`). On `/agente`, the task "Comprar remédio da pressão (Losartana 50 mg)" shows **"Preços encontrados na web · buscado hoje às HHhMM"**, each offer with its price and a **"Ver na loja"** link to the page the search found, and the nearest pharmacy from OpenStreetMap. The message in "Recados" shows "Preços na web: N ofertas, a mais barata R$ X (loja)". If the keys are missing the label says **EXEMPLO**.
- **Appointment in Google**: say "Minha consulta ficou pra sexta às quatro". The message shows **"Ver o evento no Google Agenda"** (the link returned by Google) and **"Baixar o evento (.ics)"**. The event written to Google has only the title "Consulta - <name>" and the time.
- **Connecting the account**: on the web app, click the caregiver's name (top right): it opens the settings page **`/config/:userId`** (`userId` = the caregiver id, e.g. `/config/cg_maria`). It has two tabs side by side: **Perfil** (edit name, e-mail, phone and relation) and **Apps**, with the **Google Agenda** card: status, "Conectar com o Google" / "Conectar a minha conta Google", "Testar agora", "Trocar de conta" and "Desconectar". It needs `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` and `APP_SECRET` on the server, and the redirect `<API>/api/voice/oauth/google/callback` registered in the Google Cloud client (`redirect_uri_mismatch` means it is not). While the consent screen is in "Testing", only listed test users can connect. A calendar set by `GOOGLE_SERVICE_ACCOUNT_JSON` + `GOOGLE_CALENDAR_ID` works without signing in; a connected account takes priority.

## 10. Testing

- `api/test/voice/` (209 tests): extraction, dates, the flow, the two-phase pipeline, concurrency (two processes fighting for the same actions), the worker and time policies, the agent planner, providers with simulated `fetch`, Google OAuth and service account against a simulated Google, and the integration with the real `buildApp` (people from the Repository, the routes of the web app, live message, CORS, token). They use a **real MongoDB**, so, like the other database tests, they run only with `MONGO_MEMORY=1`.
- Result on 2026-11-22: with `MONGO_MEMORY=1`, **517 tests pass** (the 308 from before plus 209); without it, 289 pass and the database tests are skipped. `tsc --noEmit` is clean for `api` and `web`.
- Checked live on 2026-11-22 with the real providers: phrase to Claude extraction, price search, OpenStreetMap pharmacy (870 m), task with the pharmacy, live push to the web app, "Eu cuido disso" saved on the server.

## 11. Run and test it

```bash
# API (module on when MONGODB_URI is set). Put the keys in api/.env.voice (git-ignored).
cd api && set -a && source .env.voice && set +a && npx tsx src/server.ts     # http://localhost:4000

# Web app on the real data
cd web && VITE_API_URL=http://localhost:4000 npx vite --port 5173             # http://localhost:5173/agente

# Fill it without a microphone (a pretend wristband)
cd api && npx tsx tools/fake-listener.ts demo --confirm --pause 2
cd api && npx tsx tools/fake-listener.ts say "O remédio da pressão tá acabando." --confirm

# The simulated wristband (microphone, buttons A and B) next to the REAL web app: speak on the left, watch the messages and tasks appear on the right
open http://localhost:4000/voice-lab/real
# What the wristband (or the lab) was heard saying, phrase by phrase, even when nothing was understood
open http://localhost:4000/voice-lab/transcripts
# or next to the older test panel
open http://localhost:4000/voice-lab/demo
```

`WEB_ORIGIN` must be the web app's origin (`http://localhost:5173`), otherwise the browser blocks the calls (the default is `http://localhost:3000`). It is also the address that `/voice-lab/real` shows on its right side, so the web app must be running there (with `VITE_API_URL=http://localhost:4000`).

## 12. Technical decisions

The decisions of the stand-alone phase (each had its own record, written in Portuguese before the module joined the repo) are summarised here. The newest one is the placement (section 3).

| # | Decision | Why |
|---|---|---|
| T1 | Listening **by window**, opened by the person (later a continuous session with a cut at silence) | Scope of 2026-11-19; battery and privacy |
| T2 | **No "possible cause" and no diagnosis**; only what was said, with the literal quote | Safety and the project's principle "report, never diagnose" |
| T3 | **Audio is not stored** | Privacy (LGPD); only text and events |
| T4 | TypeScript, Node, Fastify, zod | Same as the rest of the API |
| T5 | **MongoDB as the database and the queue** (atomic claims) | One store for data and work; no extra service |
| T6 | Actions by fixed rules, AI only extracts; **later replaced in part**: an agent chooses the steps among the available tools, and the code validates them | Flexibility with a safety net (mandatory family notice, caregiver confirmation for third parties, fallback to fixed rules) |
| T7 | **Two phases**: receive (instant) and analyse (worker) | The wristband never waits for the model; the listening never stops |
| T8 | Worker with atomic claims, concurrency per event, recovery of stuck items | Safe with several processes |
| T9 | **10 s correction window** and caregiver check by link | The person can say "no"; doubtful actions never run alone |
| T10 | Providers behind interfaces | Swap without touching the pipeline |
| T11 | Price only with a **verifiable source**, labelled with the source and the time; "nothing was bought" | No invented offers (Gemini's redirect links were rejected) |
| T12 | **Emergency only records** and runs no action | The incident side owns falls and emergencies |
| T13 | Dates in America/Sao_Paulo, ISO UTC in the database; "5º" and "quinta às três" understood | The speech provider's output varies |
| T14 | Phrases **not yet checked** stay out of the summaries | A held phrase must not count as fact |
| T15 | Time policies in the worker (reminder to checkers, eve of the appointment) | Fixed rules, no health interpretation |
| T16 | Contract enums in English, short acks ("Anotei: ...") | The wristband display is small |
| T17 | Secrets only in local, git-ignored env files | Safety |
| T18 | Tests against a **real MongoDB** | The claims and the concurrency are what must be proved |
| T19 | Front end: adaptive polling, batch queries (10 queries per dashboard, not 52); now a **live push** instead of polling | Load |
| T20 | A medicine matches by the **keywords** of its nickname ("remédio de pressão" = "o da pressão") | The person never says the registered name |
| T21 | A medicine doubt goes to **all caregivers on WhatsApp** asking "Qual remédio é?"; only a caregiver answers | The person's "Certo" cannot identify a drug |
| T22 | **Google Agenda by OAuth** ("Conectar com o Google") with the minimal scope and a calendar of its own; the service account stays as "Avançado"; the event carries only title and time | The caregiver connects in a few clicks; no health data in a third party |
| T23 | **The module lives inside the API** (`api/src/voice`), not as a separate service | See section 3 |

## 13. The family agent (`api/src/agent`)

The family chat (`/agent/conversations`) answers through the **agent core**, a module that does not depend on the web app, Meta or Twilio. Spec: `docs/superpowers/specs/2026-11-27-family-agent-whatsapp-proactive-design.md`.

- **How it answers:** a model with read tools, the **last 8 messages** as history, optional **chart blocks** (an agent message may carry `blocks`, today one `chart` of kind `bars`), and the **shared safety filter** (no diagnosis or advice reaches the family). Without a model key, or on any failure, the chat **falls back to the rules** as before.
- **Tools:** seven read tools over recorded data (`recent_messages`, `open_tasks`, `upcoming_appointments`, `week_summary`, `medications`, `show_chart`, `consultation_notes`) and three propose tools; see "The tools of the agent" below.
- **Tests:** the agent takes a `complete` override (`overrides.complete`), so tests script the model and never touch the network.
- **Settings:** `AGENT_MODEL` picks the model (falls back to `LLM_MODEL`, then the default in `api/src/voice/config.ts`).
- **Web:** the chat bubble draws a `chart` block as a plain SVG bar chart (`web/src/features/agente/chart-block.tsx`); unknown block types are ignored.
- **Proactivity:** the agent starting a message is described under "Proactivity" below.

### The WhatsApp channel (`api/src/agent/channels/whatsapp`)

A caregiver can talk to the same agent on WhatsApp. It reaches the same core and the answer is stored in the same conversation the web chat lists.

- **Inbound.** Meta calls `POST /api/webhooks/whatsapp` (signature checked, as for receipts). The webhook answers at once and handles the messages in the background. `inbound.ts` reads `entry[].changes[].value.messages[]` and never throws: text, voice notes (`audio`), buttons (`button` and `interactive` button replies) and everything else as `unsupported` (the answer is "Por enquanto eu só entendo texto e áudio."). A voice note is downloaded through the gateway and transcribed with the same speech-to-text choice as the voice routes; the answer starts with "Entendi: “…”".
- **Identity by phone.** The sender is matched to a caregiver of a person this deployment serves. The match uses `phoneKey`: digits only, and for a Brazilian mobile (55, area code, 9, eight digits) the extra ninth digit is dropped, because WhatsApp often delivers the number without it. The reply goes to the number on file. An unknown sender learns nothing except one fixed line ("Não reconheço este número..."), at most once per hour per sender. A caregiver who did not consent to WhatsApp (`consents_whatsapp === false`) gets no answer.
- **Conversation continuity.** The caregiver's conversation updated in the last 24 h is reused (same collection as the web chat, so it shows in the list); older than that, a new one starts. The title of a new one is the first 40 characters of the first message. The agent sees the last 8 messages as history.
- **Rendering.** Paragraphs as text; a chart block becomes a short series ("rótulo valor, ...") plus a link to the web chart when a web URL is known.
- **Allow-list and caps (`gateway.ts`).** The gateway sends only to numbers in `AGENT_WHATSAPP_ALLOW_TO` (compared by `phoneKey`; mandatory while the Meta test number is used), at most 50 messages per process, text cut to 1500 characters, phones masked in every log line and error, never a body in a log. A refused or failed send never throws.
- **Settings.** `AGENT_WHATSAPP=1` turns the channel on and `AGENT_WHATSAPP_ALLOW_TO` is a comma list of E.164 numbers. The server starts the gateway only with `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and a non-empty allow-list; otherwise it logs "agent whatsapp: off (... is missing)". `WHATSAPP_API_VERSION` picks the Graph version. Receiving needs more: the webhook route exists only with `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN`, and the agent runs only with the voice module (`MONGODB_URI`, `VOICE_ENABLED` not 0). When the gateway starts but one of these is missing, the server logs a warning that names it (no inbound message can arrive without the two webhook settings; the channel is inert without the module) and keeps the gateway for outbound sends.
- **Receipts are unchanged.** Delivered and read receipts still go to the incident timeline as before; the same webhook now also hands inbound messages to the agent.
- **Serialization.** Inbound batches are handled one after the other in this process (a promise chain), so two messages from one caregiver never race on the same conversation. The queue is in memory: a restart drops what was waiting.
- **Caveat: one claim before processing.** Each message id is claimed once (`agent_inbound`, kept 7 days) before it is processed, so Meta's repeated deliveries answer once. The cost: if the process dies after the claim and before the answer, Meta's retry is ignored and that message is never answered.
- **Manual check.** `pnpm --filter @nolie/api agent-whatsapp-check` (see `api/README.md`).

### Proactivity (`api/src/agent/proactive`)

The agent can speak first. Everything is **off by default** (`AGENT_PROACTIVE=0`). It states facts only; nothing reads anything into what the person said.

- **Triggers** (`triggers.ts`, pure `detect(data, now)`):
  - *Recurring report*: the same pain (with its body part), symptom or cough appears 3 or more times in the last 7 days. The nudge key is the label plus the id of the newest counted event, so the same events never nudge twice and a new event can. Events held for review (`held` and `pending`) do not count.
  - *Medicine pending*: a `medication_out` event at least 24 h old whose task is still open. One nudge per task; it says who owns it, or "sem responsável".
  - *Weekly summary*: Sunday at 18:00 in São Paulo, with the factual weekly text. One per day.
- **Text** (`compose.ts`): fixed pt-BR sentences built from the facts. No model is called.
- **Policy** (`policy.ts`, pure `decide`): quiet hours 22:00 to 07:00 São Paulo (nothing is sent, it is tried again later, not given up), at most 3 nudges per caregiver per day, and the global switch. Urgent matters never go through nudges; they stay with the alert flow.
- **Opt-in.** Per caregiver preferences: `feed` (default on) and `whatsapp` (default off). WhatsApp also needs the caregiver's `consents_whatsapp` not to be `false` and the WhatsApp gateway to be running (`AGENT_WHATSAPP=1` with its allow-list).
- **Delivery** (`engine.ts`, `feed.ts`). The nudge is added to the caregiver's conversation titled "Novidades do agente" (created at the first nudge). On WhatsApp it goes as free text when the caregiver wrote to the agent in the last 24 h, otherwise as the template `agente_novidade` (the text, on one line, is the only parameter). Each nudge is claimed with a unique record in `agent_nudges` (`caregiver|kind|key`) before anything is sent, so several workers never send it twice; the record keeps the text, the channels and the result of each. A failed channel is logged without phones or bodies and never stops the others. The engine runs from the voice worker loop, and so do the clarification jobs: they run only in the embedded worker (`WORKER=embedded`, the default); with `WORKER=external` the proactive and clarification jobs never run.
- **A reply continues the conversation.** The feed conversation is updated by every nudge, so a WhatsApp reply within 24 h lands in it and the agent sees the nudge in its history. A reply never retitles the feed (WhatsApp and the web chat both keep "Novidades do agente" as its title, so the next nudge finds it).
- **Settings.**

  | Name | Default | Meaning |
  |---|---|---|
  | `AGENT_PROACTIVE` | `0` | `1` turns the engine on |
  | `AGENT_QUIET_START`, `AGENT_QUIET_END` | `22`, `7` | Quiet hours, São Paulo hour (0 to 23) |
  | `AGENT_MAX_NUDGES_PER_DAY` | `3` | Per caregiver |
  | `AGENT_PROACTIVE_EVERY_S` | `60` | How often the worker runs the engine |

- **Preferences routes** (same bearer guard as the others):
  - `GET /api/persons/:personId/agent/preferences?caregiver_id=cg_1` answers `{"feed": true, "whatsapp": false}`.
  - `PUT /api/persons/:personId/agent/preferences` with `{"caregiver_id": "cg_1", "whatsapp": true}` changes only the fields sent and answers the result. `400 invalid_request` for a bad body, `400 unknown_caregiver` when the caregiver does not belong to the person.
- **Template.** `agente_novidade`, language `pt_BR`, category `UTILITY`, body "Nolie informa: {{1}} Se quiser, responda esta mensagem para conversar com o agente." (the variable is neither first nor last, as Meta requires). Create it with `pnpm --filter @nolie/api agent-templates --create` (dry run without the flag) and wait for the approval.
- **Two deviations from the spec (section 9).** (1) "Appointment ahead" is not rebuilt: the voice policy `remindUpcomingAppointments` already messages the family before an appointment and a second message would duplicate it. (2) "After an incident" is deferred: it needs an incident port the agent does not have yet. The dedupe key is also simpler than the spec's event-id sets (a label and week for reports, the task id for medicine, the day for the weekly).
- **Manual checks.** `agent-nudge-check` shows what the engine would say for a synthetic week and, with `--send`, sends the first text to `TEST_TO` only (see `api/README.md`).

### Clarification by conversation (`api/src/agent/clarify`)

A medicine message the person said without a clear medicine is **held** (waiting for a checker). Besides the one-time link, the agent can now ask on WhatsApp.

- **Who is asked.** The first checker (`is_checker`) of the person who did not refuse WhatsApp (`consents_whatsapp` not `false`) and turned the WhatsApp preference on. Nobody else is asked. It needs the WhatsApp gateway; without a gateway the pass does nothing and the link is the only path.
- **When.** `runClarifications` (`engine.ts`) runs from the voice worker every 60 s (job `agente-esclarecimentos`), whenever a WhatsApp gateway exists. It does not depend on `AGENT_PROACTIVE`.
- **One question at a time.** A held message is asked only when the checker has no other open question. The question is claimed first (a unique record per message and caregiver in `agent_clarifications`), so several workers never ask twice. The text is "Preciso conferir uma coisa: ele disse “...”. Qual remédio é?" with a numbered list of the registered medicines plus "Outro", or "Responda com o nome" when none is registered.
- **Delivery.** Free text when the checker wrote to the agent in the last 24 h; otherwise the template `agente_pergunta` (the question on one line is the only parameter; `pnpm --filter @nolie/api agent-templates --create` creates it with `agente_novidade`, then wait for Meta's approval). A failed send marks the question `skipped` and logs without phones or text; the link remains the fallback.
- **Expiry.** An open question counts for 24 h (`openClarificationFor`). On each pass the engine also closes (`skipped`) an open question whose message is no longer held (resolved through the link or by someone else).
- **The answer.** The checker's next WhatsApp text is read first as the answer (`choice.ts`): a number picks a medicine, the last number ("Outro") asks "Qual é o nome do remédio?" and the next short text (up to 40 characters, no question mark) is taken as the name; a medicine name also works. A confirm word ("sim"), a cancel word ("não") or "não sei" is never taken as a name; anything that is not an answer goes on to the next handler (proposals, consultation, agent).
- **Same code as the link.** `createClarifyPort` (`port.ts`) resolves like `POST /v1/check/:token/medication`: one atomic claim of the pending event, then the same confirm, reverted if the confirm fails. A message already resolved gets "Esse recado já foi resolvido por outra pessoa."

### Confirmable actions (`api/src/agent/proposals.ts`)

The agent may propose three actions, never run them. Tools: `propose_create_task` (text up to 120 characters), `propose_claim_task` and `propose_task_done` (a `task_id` of an open task, else the tool fails). The tool records a proposal and the reply carries a `confirm` block `{ type: "confirm", proposal_id, label }`; the model is told it is not done yet. A turn without a caregiver id has no propose tools.

- **Rules.** A proposal lasts **30 minutes**, belongs to **the caregiver who asked** (only that caregiver can take it), and is taken **once** (an atomic open to done or cancelled). A second answer, another caregiver or a late one gets `expired_or_taken`.
- **Execution.** `executeProposal` calls the write port wired in `voice/index.ts`: create a task (`kind: "agent"`; the title is the trimmed raw text, only the label shown to the family is escaped), claim a task for the caregiver, or mark it done.
- **On WhatsApp.** With an open proposal, "sim" (also "s", "confirmo", "ok") confirms and "não" (also "nao", "cancela", "cancelar") cancels; the answer is "Feito: ..." or "Tudo bem, cancelei.". This only applies when the proposal is the one the caregiver was just shown in the conversation WhatsApp would continue: the latest agent message of that conversation must carry the proposal's confirm block. A proposal made on the web, or one followed by another agent message, is not confirmed by a bare "sim" (the text goes to the agent); use the buttons on the web. Without an open proposal those words go to the agent.
- **HTTP** (same bearer guard): `POST /api/persons/:personId/agent/proposals/:proposalId/confirm` and `.../cancel`, body `{"caregiver_id": "cg_1"}`. Answers `200 {ok, label, done}`, `400 unknown_caregiver`, `404 not_found`, `409 expired_or_taken` or `409 failed`.
- **Web.** The chat draws a `confirm` block as two buttons that call these routes.

### Consultation notes (`api/src/agent/consultations.ts`)

A caregiver can record what a doctor said. **Only the text is kept; the audio is never stored.**

- **Consent rule.** Nothing is transcribed or stored without consent. On the web, the upload needs `consent=1` (else `400 consent_required`). On WhatsApp the caregiver says "consulta" or "consulta: ..." (a leading "consulta" followed by ":" or a dash; "Consulta de amanhã é que horas?" is an ordinary question and goes to the agent); the agent asks whether the elder and the doctor consented and starts a **30-minute consultation mode**; the next voice note in that window is transcribed and saved, and the mode ends. The agent does not check the answer: on WhatsApp the consent is implicit in sending the audio after the consent question (nothing is asked to be typed as "sim"); only the web upload has an explicit `consent=1`. A voice note with no speech gets "Não consegui entender o áudio" and the mode stays.
- **Routes** (bearer guard, `caregiver_id` in the query and must belong to the person):
  - `POST /api/persons/:personId/consultations?caregiver_id=cg_1&consent=1` with the audio as the body (`Content-Type: audio/...`, at most 25 MB). It is transcribed in memory; answers `201 {id, length}`, `422 no_speech`, `400 audio_required`.
  - `GET /api/persons/:personId/consultations?caregiver_id=cg_1` lists `{id, at, title, length}` (no transcript, newest first); `title` is the nearest appointment within 12 hours of the note, else `null`.
  - `DELETE /api/persons/:personId/consultations/:cid?caregiver_id=cg_1` answers `{ok: true}` or `404 not_found`.
- **Asking.** The tool `consultation_notes` (`days` 1 to 90, default 30) returns the notes newest first with date, appointment title and the literal text, cut to **1500 characters in total** per answer. The agent quotes it and does not interpret.

### The tools of the agent

Seven read tools: `recent_messages`, `open_tasks`, `upcoming_appointments`, `week_summary`, `medications`, `show_chart`, `consultation_notes`. Three propose tools (only when a caregiver is known): `propose_create_task`, `propose_claim_task`, `propose_task_done`.
