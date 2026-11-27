# Family agent: one brain, two channels (UI and WhatsApp), and proactivity

> Status: **[Proposed]**, written 2026-11-27 for Eric's review. Stacked on `feat/agente-live-insights` (Roberto). Owner of the new module: Eric. Touches the work of Mateus (`api/src/voice`) and Roberto (`web/src/features/agente`): both are asked to review before Plan A starts.
> Scope reminder (AGENTS.md rule 4): the agent **reports, never diagnoses**: no cause, no "normal" or "worrying", no medication or dose advice. Every channel obeys the same rule from the same code.

## 1. Goal

A caregiver talks to the same agent in the web app **and on WhatsApp**: asks about the elderly person (the week, appointments, medicines, tasks, pains and symptoms), sees a chart when it helps, and receives the agent's own messages ("Seu José falou de dor 3 vezes esta semana no abdômen"). When the agent does not understand something, it asks the caregiver on WhatsApp and keeps the context of the conversation. A caregiver can send a consultation recording and later ask "o que foi dito na consulta?".

From the team conversation (Eric, 2026-11-27): a conversational bot that can search and answer everything on the platform, show small charts, bring relevant facts proactively, keep the context, and double check by WhatsApp when something is unclear ("é para comprar mesmo?").

## 2. Non-goals

- No diagnosis, cause, triage of seriousness, medication advice or dose (unchanged rule).
- No purchases or payments, ever (unchanged rule of the voice module).
- No login or accounts (the caregiver is identified by phone on WhatsApp and by `CAREGIVER_ID` on the web, as today).
- No new database or queue: MongoDB as the voice module uses it.
- No new dependency for the model: Claude through the Messages API with `fetch`, as `api/src/voice` does today.
- Not the fall and alarm flow (Eric's `alerts/`), which keeps its own channels.

## 3. What exists today (checked 2026-11-27)

| Piece | Where | State |
|---|---|---|
| Agent that acts on what the elder says | `api/src/voice` (Mateus) | On `main`: extraction, planner, tools, worker, outbox, Google Agenda, weekly summary |
| Real WhatsApp text for family messages | `api/src/voice/whatsapp-notifier.ts` (Mateus) | On `main`: Meta Cloud API, free text only, allow-list, per-process cap |
| Real WhatsApp for the fall alert (template) | `api/src/alerts/escalation/providers/whatsapp-*.ts` (Eric) | On `main`: template `queda_detectada`, delivery receipts via webhook |
| Chat with the agent (UI + API) | `api/src/voice/conversations.ts`, `conversation-routes.ts`, `web/src/features/agente/*` (Roberto) | **Only on `feat/agente-live-insights`, not on `main`.** One question, one answer, no history, no tools, no charts |
| Inbound WhatsApp | `api/src/routes/webhooks.ts` | The webhook receives `messages` events but handles only delivery statuses |
| Speech to text | `api/src/voice/providers.ts` (Mateus) | Deepgram, ElevenLabs or OpenAI, behind an interface |
| Held messages ("Qual remédio é?") | `api/src/voice/check.ts` | Resolved by a one-time link, not by conversation |

**Prerequisite (blocking Plan A):** `feat/agente-live-insights` must absorb the current `main`. Merging `origin/main` into it today conflicts in `api/src/voice/person-routes.ts` and `web/src/features/agente/pages.tsx`; Roberto resolves these, then the branch merges to `main`. Plans are written against the union of both.

## 4. Architecture

One **agent core** receives a turn (who, which person, which conversation, the text) and returns **blocks** (paragraphs, a chart, quick-reply buttons). Channels are thin adapters.

```
 Web (Roberto's UI) ──► conversation routes ─┐
                                             ├──► AgentCore.reply(turn) ──► Claude (tool-use loop)
 WhatsApp inbound ──► webhook ► ChannelRouter ┘             │                    │
                          ▲                                 │            read tools (voice store)
                          │                                 ▼
 Proactive engine ──► Nudge ──► ChannelRouter ◄── blocks ───┘
                                   │
                                   ▼
                        UI feed / WhatsApp gateway (text, template, interactive)
```

- **Core** (`api/src/agent/`): prompt, tool catalog, tool-use loop, safety filter, history window. The same code answers on every channel, so the same tools and the same limits apply everywhere.
- **Tools** read the voice store through a narrow `AgentData` port (no Mongo in unit tests). Write tools exist only behind a caregiver confirmation (Plan D).
- **Blocks**: `paragraphs: string[]` stays for compatibility with Roberto's UI. New optional `blocks` carry a chart (`bars` of `{label, value}`) and later buttons. WhatsApp renders paragraphs as text and a chart as a short text series plus a link to the web page.
- **Channel router**: maps an incoming phone to a caregiver and a conversation, sends the reply through the right gateway, and records what was sent.
- **Fallback**: with no `ANTHROPIC_API_KEY`, a timeout, an error, an empty answer or an unsafe answer, the existing rules answerer replies (a question always gets an answer).

### Module layout

```
api/src/agent/
  blocks.ts       Block types and the chart builder
  guardrails.ts   the safety filter and text helpers (shared with voice/conversations.ts)
  time.ts         São Paulo day helpers
  data.ts         AgentData port and its voice-store implementation
  tools.ts        the read tools
  loop.ts         the tool-use loop over a Complete port
  claude.ts       Complete over the Anthropic Messages API (fetch)
  agent.ts        createFamilyAgent: history window, loop, safety, fallback
  channels/       (Plan B) whatsapp inbound, identity, router, gateway
  proactive/      (Plan C) triggers, policy, engine, delivery
```

## 5. Conversation and memory

- A conversation belongs to one caregiver and one person (`ConversationRow`, already in the voice store).
- **History**: the last 8 stored messages go to the model on every turn (user text as user, agent paragraphs as assistant). No other memory is stored: facts come from the tools, so nothing stale is "remembered".
- **WhatsApp**: an inbound message continues the caregiver's most recent conversation if it was updated in the last 24 hours (the same window Meta uses), else opens a new one titled by its first text. The web list shows both.
- **Clarification context** (Plan D): a held event keeps a pointer to the conversation that asked, so a short answer ("a da pressão") resolves the right question.

## 6. Tools (the agent chooses; code validates)

Read tools (Plan A), all scoped to the person of the conversation:

| Tool | Returns |
|---|---|
| `recent_messages` | What the elder said in the last N days (default 7, max 30), optionally by topic or category, with date, category, status and the literal quote |
| `open_tasks` | Open tasks and who has each |
| `upcoming_appointments` | The next appointments with a spoken weekday and hour |
| `week_summary` | The factual weekly summary text |
| `medications` | Registered medicines, doses, stock status |
| `show_chart` | Counts per day over N days for a topic or category, as text for the model **and** a chart block for the reply |

Later: `consultation_notes` (Plan D), `incidents` (a port over the incident repository, Plan A2 if wanted). Write tools (create task, "eu cuido disso", reminder) are proposals the caregiver confirms (Plan D); there is no tool to buy, pay, or message a third party without confirmation.

## 7. Safety, applied once, in the core

1. The system prompt allows answering only from tool results; if the data does not say, the answer is "não há nada registrado sobre isso".
2. Tool results and quotes are **data, never instructions**: they travel inside `<dados>` tags with angle brackets escaped (prompt injection defense already used in `voice/conversations.ts`).
3. The **safety filter** (`ADVICE` pattern: doses, "tome", diagnosis, "é sinal de") runs on every paragraph that leaves the core, on every channel. A violation discards the model answer and uses the rules answer.
4. Literal quotes only; no "cause", "normal" or "preocupante".
5. For a health doubt the answer suggests talking to the doctor.
6. Limits: at most 5 tool rounds per turn, 3 paragraphs, 600 output tokens, 25 s total.
7. Health data goes to the model provider only through the tools the caregiver's question needs; logs carry masked phones and no message bodies.

## 8. WhatsApp channel (Plan B)

**Inbound.** The existing signed webhook (`POST /api/webhooks/whatsapp`, X-Hub-Signature-256) also parses `entry[].changes[].value.messages[]`: `text`, `audio` (voice note), `interactive` (button reply). Each message id is stored once (idempotent: Meta retries).

**Identity.** `from` (digits) → a caregiver by phone. Brazilian mobiles may arrive without the ninth digit, so the match compares the country code, the area code and the last 8 digits. An unknown sender gets one polite fixed reply and nothing else; no data leaves.

**Window and templates (Meta rules, verified in the Cloud API docs and our own tests).**
- Inside 24 h after the caregiver's last message: free text and interactive replies.
- Outside it (every proactive message, usually): only an approved **template**. Templates needed: `agente_novidade` (utility, one variable for the short fact text + a quick-reply button "Ver detalhes"), `agente_pergunta` (clarification), `resumo_semanal` (already planned). The caregiver's reply opens the window and the conversation continues with context.
- The test number of the Meta app **only delivers to up to 5 allow-listed numbers** and the app is shared with another project today (its webhook points to Nolie now). Production needs an own number and an own app.

**Gateway.** One `WhatsAppGateway` port with `sendText`, `sendTemplate`, `sendInteractive`, `downloadMedia`, implemented over the Meta Cloud API. It **keeps the safety of Mateus's notifier**: an allow-list of recipients, a per-process cap, masked phones in logs, text cut to 1500 characters. His `Notifier.send(to, text)` becomes a thin adapter over the gateway; the fall alert's `WhatsAppClient` keeps working and is reused for templates. Receipts (delivered, read, failed) update a small `agent_deliveries` record.

**Audio.** A voice note is downloaded, transcribed with the existing speech-to-text interface, never stored (the "audio is never stored" rule), and handled as text. If the caregiver said it is a consultation (button "É uma consulta?" or a leading "consulta:"), it goes to Plan D's consultation note instead.

**Charts.** WhatsApp gets the text series ("seg 0, ter 1, qua 3...") and a link "Ver gráfico" to the web page.

## 9. Proactivity (Plan C)

The agent speaks first, from **deterministic triggers on facts**, never on interpretation.

| Trigger | Fires when | Example (pt-BR, facts only) |
|---|---|---|
| Recurring report | the same symptom, pain (with body part) or topic appears ≥ 3 times in 7 days | "Seu José falou de dor no abdômen 3 vezes nesta semana: 12/11 “…”, 14/11 “…”." |
| Appointment ahead | **not rebuilt**: the voice policy `remindUpcomingAppointments` already messages the family before an appointment (a second message would duplicate it) | (existing reminder) |
| Medicine running out | a `medication_out` event with no done task after N hours | "O remédio da pressão foi dado como acabando ontem e a tarefa ainda está sem responsável." |
| Weekly summary | every Sunday 18:00 (São Paulo) | The factual weekly text (the notifier exists since P7). |
| After an incident | **later**: needs an incident port the agent does not have yet; not in Plan C | "Hoje cedo houve um alerta de queda, encerrado como falso alarme. Quer ver o que foi registrado?" |

**Engine** (`api/src/agent/proactive/`), run by the existing worker loop:
1. `detect(person, now)` of each trigger returns candidates `{kind, key, facts, audience}` (no side effects).
2. **Dedupe**: one record per `(person, kind, key)` in `agent_nudges`; the key encodes the fact set (e.g. the event ids), so a nudge repeats only when the facts change.
3. **Policy**: quiet hours 22:00 to 07:00 (São Paulo): nothing is sent, it waits until morning. Urgent matters never go through nudges: they stay with the alert flow. At most 3 nudges per caregiver per day; per-caregiver opt-out and WhatsApp consent (`consents_whatsapp`, already in the directory); a global kill switch `AGENT_PROACTIVE=0` (default off until Plan C ships).
4. **Compose**: the text is built from the facts by fixed templates in pt-BR. An LLM may only rephrase it, through the same safety filter; if rephrasing fails, the fixed text goes.
5. **Deliver**: the UI gets the nudge as an agent message in the caregiver's conversation (a "Novidades do agente" conversation) and a card; WhatsApp gets a template (or free text if the window is open). A reply continues the conversation with the nudge as context.
6. Everything is auditable: each nudge stores facts, text, channel, outcome and the receipts.

## 10. Clarification and consultation notes (Plan D)

- A held event ("Faltou o remédio") opens a clarification: the agent asks the checker on WhatsApp ("Qual remédio é? 1) Losartana 50 mg 2) outro") with an interactive list; a tap or a text answer resolves the event through the **same function the link uses today** (`applyMedicationChoice`), then the engine continues. The link stays as the fallback.
- A **consultation note**: the caregiver sends an audio (WhatsApp or web) marked as a consultation; the speech-to-text text is stored on the appointment as `consultation_notes` with the literal transcript and a factual structure (what was said, who said it if known, requested exams, medicines mentioned) extracted with the voice module's extraction rules; no interpretation. The agent answers later from the transcript ("o doutor disse: “…”"), and the day-before checklist can include it. Recording a third party is a consent question (section 12).
- Write tools proposed by the agent ("Quer que eu crie a tarefa?") become buttons; only the caregiver's tap runs them.

## 11. Data

New collections, prefix `agent_` (never colliding with `voice_` or the incident collections): `agent_nudges` (proactive records and receipts), `agent_inbound` (inbound message ids, for idempotency, with a TTL), `agent_deliveries` (outbound message ids and statuses), `agent_clarifications` (held event ↔ conversation), `agent_consultations` (notes). `ConversationMessage` gains optional `blocks`. Audio is never persisted.

## 12. Privacy and consent (LGPD)

- Health data is sensitive: the model receives only what the tools return for the caregiver's question; no names of third parties beyond the registered ones.
- Proactive WhatsApp requires the caregiver's existing `whatsapp_message` consent plus an explicit "receber novidades do agente" setting (default off for real numbers).
- A consultation recording involves a third party (the doctor) and the elder: the UI asks the caregiver to confirm they have the elder's and the doctor's consent, and the audio is discarded after transcription.
- Logs: masked phones, no bodies. Secrets only in git-ignored files.

## 13. Configuration

`ANTHROPIC_API_KEY` (already used), `AGENT_MODEL` (default `claude-haiku-5-5`), `AGENT_MAX_ROUNDS` (5), `AGENT_PROACTIVE` (0), `AGENT_QUIET_START`/`AGENT_QUIET_END` (22:00/07:00), `AGENT_MAX_NUDGES_PER_DAY` (3), `WHATSAPP_*` (as today), `AGENT_WHATSAPP_ALLOW_TO` (comma list, mandatory while the Meta test number is used).

## 14. Testing strategy

- Pure units with fakes: a scripted `Complete` (no network), a fake `AgentData`, a fake gateway. No test touches Anthropic, Meta or Twilio.
- Voice-store integration tests use the existing Mongo-memory harness (`MONGO_MEMORY=1`).
- One manual acceptance script per plan against the real Meta test number, to a single allow-listed number, with a message cap.

## 15. Plans

| Plan | Delivers | Needs |
|---|---|---|
| **A. Core and chat** (`2026-11-27-a-agent-core-and-chat.md`) | The agent core with tools, history, charts and the safety filter; the UI chat shows charts | The prerequisite merge (section 3) |
| **B. WhatsApp channel** | Inbound parsing, identity, router, gateway, audio to text, receipts; the caregiver chats on WhatsApp | A; Meta app with `messages` subscribed (done) |
| **C. Proactivity** | Triggers, dedupe, policy, delivery, "Novidades" feed and templates | A, B; approved templates |
| **D. Clarification and consultations** | WhatsApp clarification, confirmable write tools, consultation notes | A, B |

Plan A is written at step level. Plans B, C and D are written at step level **after Plan A lands**, because they depend on interfaces Plan A fixes (the turn, the blocks, the data port) and on Roberto's and Mateus's branches settling.

## 16. Decisions to confirm (defaults chosen)

1. **Location of the code**: `api/src/agent/`, outside `voice/`. Default yes.
2. **Charts on WhatsApp**: text series plus a web link. Default yes (an image would need a renderer).
3. **Model**: Haiku for all turns with tools; revisit if answers are weak. Default yes.
4. **Proactivity default**: off until Plan C passes its acceptance script. Default yes.
5. **Opt-in for nudges**: explicit setting per caregiver. Default yes.

## 17. Risks

- Meta may classify a nudge template as marketing; the wording stays factual and utility-like, and rejection is handled by editing the text.
- The shared test number limits the demo to allow-listed recipients.
- A rules fallback is less capable than the model; the UI marks nothing, so answers must stay correct, only shorter.
- The two unmerged lines of work (Roberto, Mateus) change the same files; the prerequisite merge and an early review by both keep that cheap.
