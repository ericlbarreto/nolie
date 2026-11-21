# 06. Health insights and reports

> Status: **[Proposal]** from the team conversation. Nothing built yet. Last updated: 2026-11-18. Owner: Mateus (extraction) and Robério (display).

## The idea (from the team conversation)

An adult looks after themselves; **an elderly person often does not**, and a relative cannot write down everything they say. Nolie listens (`05-voice-and-listening.md`), and from what the person **says** it builds a record:

- **Pain**: where, how often ("leg pain", how many times this month).
- **Medication**: what they say they took or did not take.
- **Symptoms**: for example cough or shortness of breath, as the person describes them.
- **Appointments**: "go back to the doctor in a month".

Before the next appointment the system produces a **report of the month**: what the person reported, how often, and when. The team's example: the doctor visit is on the 9th; the family gets a PDF with the account of the previous weeks.

## Principles

1. **Report, never diagnose.** The report says "mentioned leg pain on 7 days" and never "likely a clot". *[Proposal; see `10-privacy-lgpd-security.md`]*
2. **Every item is traceable**: date, time, and the sentence (or a short excerpt) it came from, so a human can check it.
3. **Counts, not conclusions**: frequency and timeline; interpretation belongs to the doctor.
4. **The family and the doctor decide.** The system never changes medication or schedules treatment by itself.
5. **Uncertainty is shown**: low-confidence extractions are marked.

## What a record looks like *[Proposal; shapes in `shared/` once agreed]*

| Field | Example |
|---|---|
| `type` | `pain`, `medication`, `symptom`, `appointment`, `help_call` |
| `detail` | "left leg", "took the blood-pressure pill", "cough at night" |
| `occurred_at` | timestamp from the server clock |
| `source_excerpt` | short excerpt of the transcript |
| `confidence` | extraction confidence (low / medium / high) |

## Dashboard views *[Proposal]*

- **Timeline** of reports and events (falls, SOS, what the person said).
- **Counters** for the last 7 and 30 days (for example, times pain was mentioned).
- **Monthly report** (PDF): summary plus the list of items with dates, designed to be handed to a doctor.

## Appointments and calendar

The team wants the system tied to the person's **calendar** so the report is ready before a visit *[N2 in `01-scope.md`]*. **[Open]** which calendar and how it is connected.

## Open

- **[Open]** Which symptoms and sounds are in scope for the first version.
- **[Open]** Cough: counting coughs from audio is different from interpreting them. Decide what is shown and with what wording (`10-privacy-lgpd-security.md`).
- **[Open]** Who sees the reports (all family members? only an owner?).
- **[Open]** How long reports and transcripts are kept.
