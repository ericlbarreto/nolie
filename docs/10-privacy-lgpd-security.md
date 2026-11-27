# 10. Privacy, LGPD and security

> Status: **[Proposal]** and checklist. **This is not legal advice**; a lawyer must review before any real use. Last updated: 2026-11-24.

## Why this matters more here

Nolie handles **health-related information** and **voice recordings of elderly people** in their homes, and the voice can include other people (family, visitors). Under Brazil's data protection law (LGPD) health data is treated as **sensitive personal data** *[Unverified here: confirm the exact articles with a lawyer]*, which raises the bar for consent, security and purpose.

## Rules for the team

1. **Only fictional or team-member data** in demos and tests. No real elderly person's data, voice or phone number without written consent.
2. **Consent first.** The elderly person (or their legal guardian) must agree to the wristband listening and to sharing information with named family members. Contacts must agree to receive automated calls (`07-family-and-contacts.md`).
3. **Collect the minimum.** Prefer event-triggered clips over continuous audio (`05-voice-and-listening.md`).
4. **Store text, not audio.** Do not keep raw audio by default; if kept, set a short retention and a delete option *[Proposal; Mento reference repo used the same approach]*.
5. **Report, never diagnose.** The system says what was said or detected. It never states or implies a diagnosis or a treatment decision.
6. **No sensitive inferences** beyond what the person said (no mood, mental-state or cognitive-decline guesses).
7. **Traceability**: every extracted item points to its source (time and short excerpt) so a human can check it.
8. **Access control**: only authorized family members see reports and audio; log who accessed what *[Proposal]*.
9. **Secrets** (Wi-Fi password, API keys, tokens) live only in git-ignored files. Never paste them in chat or commit them.
10. **Synthetic data** is stated in the footer "Dados sintéticos. Não substitui o 192." on every screen; no extra badge (D14).

## Regulatory caution *[Open: needs checking]*

If the product **claims to detect or diagnose** a medical condition (for example from cough sounds), it may be treated as a **medical device** in Brazil and require registration with the health regulator (ANVISA). Wording such as "monitoring and alerts" is different from "diagnosis". **Nobody on the team has checked this.** Until it is checked: no diagnostic claims, no clinical accuracy claims, and a visible "not a medical device" notice.

## Security checklist *[Proposal]*

- HTTPS everywhere; a per-device token for wristband requests.
- Passwords and tokens never in source control (`.gitignore` covers `.env` and `secrets.h`).
- Dashboard login before real data (`07-family-and-contacts.md`).
- Encrypt stored data and backups; define who can read the database.
- The **30 s clips saved after a fall** are written to `api/data/clips/` on the machine running the server (git-ignored). Use only team members' voices in tests, delete the folder after demos, and define retention and access control before any real use.
- **What the virtual wristband demo stores** (Flow A, `28-test-on-a-phone.md`):
  - **Location:** only the person's **latest** phone location, **in the API's memory** (lost on restart), used for at most 6 hours; sent only after the "Compartilhar localização" tap and the browser permission, with "Parar de compartilhar" as the off switch. Stopping also deletes the last point on the server (`DELETE /api/persons/:id/location`, best effort: if that call fails, the point still ages out after 6 hours or goes with an API restart). Never a room.
  - **Transcripts:** what the person says is sent to a speech-to-text provider (Deepgram in the current setup) and the **text** is stored as recados and tarefas in the database named by `MONGODB_URI`. Confirm what the provider keeps.
  - **Audio:** the 30 s clip after a fall is written to `api/data/clips/` (git-ignored) and kept for the evaluation; **delete the folder after the evaluation**. The audio of ordinary phrases is not kept.
  - "Limpar relatos" (`/pulseira?dev=1`, `POST /api/voice/v1/dev/reset`) clears the person's voice data (recados, tarefas, reminders, appointments, events, utterances and outbox; `api/src/voice/store.ts`); it is off when the API runs with `DEV_TOOLS=0`.
  - Only team members' voices and fictional data.
- Retention policy and a way to delete a person's data on request.
- If an AI model processes transcripts, check what the provider stores and whether it trains on the data; prefer providers with zero-data-retention options *[Unverified: confirm per provider]*.

## Open

- **[Open]** Consent flow and wording (who signs, how it is recorded).
- **[Open]** Retention period for transcripts, extracted facts and any audio.
- **[Open]** Whether a legal review happens before the hackathon demo with real people (recommended: no real people).
- **[Open]** The regulatory position (above).
