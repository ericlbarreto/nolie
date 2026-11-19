# 21. Accounts, caregivers and incidents

> Status: **[Proposal]**. Derived from the Paper UI (`20-ui-to-api-map.md`) and from the idea that a caregiver is **not necessarily family**. Last updated: 2026-11-18. Data model for the API; nothing is built.

## Principle: caregiver, not "family"

The UI labels people as "filha", "filho", "neta" (Maria, Pedro, Ana). The product should treat them all as **caregivers** linked to a **person** (the one being cared for), with the family relationship as a **label**, not a type. A caregiver can be a daughter, a neighbour, a friend or a professional.

## Entities

```
User ──(CareMembership)── Person ── Device
                            │
                            ├── Incident ── IncidentEvent (timeline), SensorTrace, Triage
                            ├── Message ("recado") ── Task
                            ├── Insight
                            └── AgentConversation
```

| Entity | What | Key fields *[Proposal]* |
|---|---|---|
| **User** | An account that logs in (a caregiver) | `id`, `name`, `phone`, `email?`, auth data |
| **Person** | The elderly person being cared for | `id`, `display_name` ("Seu José"), `birth_year` or age, `phone` (so the family can call), `address?`, `rooms?` |
| **CareMembership** | The link between a User and a Person | `person_id`, `user_id`, **`label`** (free text: "filha", "vizinho", "enfermeira"), **`kind`** (`family`, `friend`, `neighbor`, `professional`), **`role`**, `escalation_order`, `channels` (`whatsapp`, `call`), `accepts_ai_calls`, `consented_at`, `lives_near?` |
| **Device** | A wristband or a virtual wristband (a phone) | `id`, `person_id`, `kind` (`wristband` or `virtual_phone`), `token` (hash), `last_seen_at`, `battery`, `firmware`, `thresholds` |
| **Incident** | A fall, an SOS (or another alert) from detection to resolution | below |
| **IncidentEvent** | One step in an incident's timeline | `at`, `kind`, `actor`, `payload` |
| **SensorTrace** | "O que a pulseira sentiu": the phases around the fall | phases (normal, free fall, impact g, still), start and end times |
| **Triage** | The "Você está bem?" step and its result | question, clip length, transcript, `result`, explanation |
| **Message** | A "recado" the person said | transcript, `category` (saúde, consulta, remédio, sono, other), `agent_summary`, source clip |
| **Task** | Something that needs a caregiver (buy a medicine, take them to an appointment) | `title`, `kind`, `status`, `assignee_membership_id?`, `done_by?`, `details` |
| **Insight** | A weekly finding (for example dizziness 3 times) | `kind`, text, references to messages and incidents |
| **AgentConversation** | A chat between a caregiver and the agent | messages, created by |
| **EscalationPolicy** | Who to alert, in which order, how long to wait | steps (below) |

### Roles *[Proposal, to confirm]*

| Role | Can |
|---|---|
| `owner` | Everything: add or remove caregivers, change the escalation policy, delete data |
| `caregiver` | Receive alerts, resolve incidents, claim tasks, talk to the agent |
| `viewer` | See the dashboard and history only; not notified unless chosen |

The UI does not draw caregiver management, so the roles are a **suggestion** for the team.

## Incident

| Field | Meaning |
|---|---|
| `id`, `person_id`, `device_id` | Identity |
| `type` | `fall`, `sos` (and later `near_fall`) |
| `status` | `open` → `acknowledged` → `resolved` (or `false_alarm`, or `cancelled` by the person) |
| `opened_at`, `resolved_at`, `resolved_by` | Times and the caregiver who closed it |
| `resolution` | `false_alarm`, `ok_confirmed` ("Maria confirmed on site"), `help_arrived`, `emergency_called` |
| `location` | `{ room?, lat?, lng?, accuracy_m?, captured_at, source }` where `source` is `registered`, `wifi`, `phone` |
| `timeline` | Ordered `IncidentEvent` list |

### Lifecycle (from the UI)

```
sensed ─► triage_asked ─► (person answers "ok") ─► resolved (cancelled, no alarm)
                       └─► no_response / needs_help ─► notify step 1 (WhatsApp)
                              ─► wait 2 min ─► notify step 2 (AI call) ─► ... ─► SAMU 192 guidance
   any step ─► a caregiver acknowledges ─► acknowledged ─► resolved / false_alarm
```

`IncidentEvent.kind` values *[Proposal]*: `sensed`, `triage_asked`, `triage_result`, `notify_sent`, `notify_delivered`, `notify_read`, `call_started`, `call_answered`, `acknowledged`, `samu_guidance`, `resolved`, `note`. The dashboard shows these as "Quem já foi avisado".

## Escalation policy

```
EscalationPolicy {
  person_id,
  triage_wait_s: 30,                 // "no response in 30 s"
  steps: [
    { order: 1, membership_id: Maria, channel: "whatsapp", wait_s: 120 },
    { order: 2, membership_id: Pedro, channel: "call",     wait_s: 120 },
  ],
  samu_guidance_after_s: ...         // then: tell the caregivers to call 192
}
```

- The **order** comes from `CareMembership.escalation_order` unless a custom policy is set.
- An acknowledgement from any caregiver **stops** the remaining steps.
- **The system alerts; people decide.** Nolie does not call emergency services itself *[Open: confirm]*. It advises the caregiver to call 192, as the UI says ("Se você acha que é grave, não espere a Nolie").

## Adding caregivers

- An **owner** invites a person by phone number (the invitation goes by WhatsApp or a link). The invitee creates or confirms an account and **accepts**.
- Consent for **AI phone calls** is recorded per caregiver (`accepts_ai_calls`, `consented_at`) (`10-privacy-lgpd-security.md`).
- A caregiver can belong to **several people** (for example, a professional carer).

## Tasks and ownership (agent)

The UI's task actions map to states: `open` (*Sem responsável*) → `assigned` (*Maria cuida disso*) → `done` (*Feito por Pedro*).

- *Eu cuido disso* = claim for myself.
- *Pedir para alguém* = assign to a chosen caregiver, **or** ask the family group: **the first to reply becomes the owner**.
- *Passar para outra pessoa* = reassign. *Marcar como feito* = done.

## API surface

REST for the data above and WebSocket for live updates are listed in `20-ui-to-api-map.md`. Shared shapes go in `shared/` **only after the team agrees** (`13-working-rules.md`).

## Open

- **[Open]** Authentication method (phone number with a code, email, social login) and who builds it.
- **[Open]** One person per account or several people per family account (the UI shows one: "Seu José").
- **[Open]** Whether a caregiver can see **everything** (including transcripts) or only what the owner shares.
- **[Open]** Data deletion: what is removed when a caregiver leaves or a conversation is deleted (the UI says deleting a conversation removes it from the whole family's history while messages and tasks stay).
