# AGENTS.md: Nolie

> Entry point for any AI agent (Claude Code, Codex, Cursor, etc.) and for anyone new to this repository.
> If the user says **"Study the repository"** (or "Estude o repositório"), follow [How to study this repository](#how-to-study-this-repository).

## Language policy

- **Everything in the repository is written in English**: documentation, code comments, commit messages, file names. *[Proposal: copied from the Mento reference repo; confirm with the team.]*
- **The product itself is in Brazilian Portuguese (pt-BR)**: dashboard text, messages to the family, voice interactions.
- The team chats in Portuguese. In chat, reply in the user's language, but write repo files in English.

## What Nolie is (in 5 lines)

**Nolie** is a wristband for elderly people living at home. A small device (prototype: **M5StickC Plus2**) detects **falls** with its motion sensor, sounds an alarm with a window to cancel false alarms, and sends the alert over Wi-Fi to a server and a **family dashboard**. Planned: **active listening** to catch calls for help and to extract **pain, medication and symptoms** from what the person says, producing a **monthly report** for the doctor, and an **AI agent that phones the family** on a fall.

## Current context (important)

- **Stage:** hackathon prototype. The scope and the schedule are in `docs/01-scope.md` and `docs/14-work-split.md`.
- **Team and areas:** Robério = front end (`web/`); Eric = fall detection and alarms (`firmware/`, `api/alerts/`); Mateus = voice (`api/voice/`).
- **Hardware limits are real** and shape the scope: 200 mAh battery, passive buzzer (beeps only, no speech), no GPS, no cellular, Wi-Fi 2.4 GHz only. Read `docs/02-wristband-hardware.md` before promising a feature.
- There are **no** customers, no proven efficacy and no regulatory approval. Never present them as facts.

## How to study this repository

Read in this order. Always read 1 to 4.

1. `docs/00-product-vision.md`
2. `docs/01-scope.md`: **what we build and what we do NOT build**. Source of truth for scope.
3. `docs/11-decisions.md`: decisions made and open questions.
4. `docs/13-working-rules.md`: how we work in parallel.
5. Then, depending on the task:
   - Wristband, sensors, limits → `docs/02-wristband-hardware.md`
   - Fall detection (algorithm, thresholds, data) → `docs/03-fall-detection.md`
   - Alarms and escalation (cancel window, family, phone call) → `docs/04-alarms-and-escalation.md`
   - Listening and speech → `docs/05-voice-and-listening.md`
   - Health insights and reports → `docs/06-health-insights-and-reports.md`
   - Family and contacts → `docs/07-family-and-contacts.md`
   - Location → `docs/08-location.md`
   - Architecture and data shapes → `docs/09-architecture-and-data.md`
   - API (framework, WebSocket endpoints, protocol, audio, phone location) → `docs/19-api-design.md`
   - UI screens mapped to the API, and UI/implementation mismatches → `docs/20-ui-to-api-map.md`
   - Caregivers, accounts, incidents, escalation policy → `docs/21-accounts-caregivers-incidents.md`
   - Eric's task plan (fall detection, incidents, escalation) → `docs/22-fall-and-incident-plan.md`
   - Connecting the phone (location, Bluetooth) → `docs/23-phone-connection.md`
   - **Product overview and hackathon rules** → `docs/25-product-and-hackathon.md`
   - **Features, screens and front-end architecture** → `docs/26-features-and-frontend.md`
   - **Active listening API (the voice module in `api/src/voice`: pipeline, routes, data, providers, decisions, how to run it)** → `docs/27-active-listening-api.md`
   - **API contract draft (events from the calibrated detector, the 30 s audio clip, commands, REST)** → `docs/24-api-contract-draft.md`
   - Privacy, LGPD, security → `docs/10-privacy-lgpd-security.md`
   - Vocabulary → `docs/12-glossary.md`
   - Who owns what → `docs/14-work-split.md`
   - Demo preparation → `docs/15-demo-runbook.md`
   - Repo layout → `docs/16-repo-structure.md`
   - UI references → `docs/17-ui-references.md`
   - Research done (with sources) → `docs/18-research-log.md`

When done studying, answer with: (a) product summary, (b) scope, (c) open decisions, (d) what still needs to be done.

## Repository map

```
AGENTS.md  CLAUDE.md  README.md
web/         Vite + React front end (Robério)
api/         Server (shared composition point)
  alerts/      fall and alarm logic (Eric)
  voice/       audio, speech, insights (Mateus). The code is in `api/src/voice/`; `api/voice/lab/` holds the dev lab pages
firmware/    wristband program (Eric)
shared/      agreed data shapes (@nolie/shared, Zod)
docs/        numbered product documentation
package.json  pnpm-workspace.yaml  tsconfig.base.json   (pnpm workspace: api, shared)
```

**If you work for one person:** ask which person they are and only edit that person's folders (`docs/14-work-split.md`).

## Rules that always apply

1. **Scope first.** Check `docs/01-scope.md` before proposing anything large. If it is not in Must/Should, do not build it without approval.
2. **Do not invent facts.** Metrics, customers, prices and competitor features only with a source and a date. Mark what is unverified.
3. **Respect the hardware limits** (`docs/02-wristband-hardware.md`).
4. **Report, never diagnose.** No medical diagnosis, no psychological inference.
5. **Privacy.** Audio and health data of elderly people are sensitive. Only fictional or team-member data in demos and tests. No real person's data without consent.
6. **Secrets never go in the repo.** Wi-Fi passwords, API keys and tokens live in git-ignored files.
7. **Synthetic data only.** Screens carry the footer "Dados sintéticos. Não substitui o 192."; no extra "simulated data" badge (D14).
8. **Document decisions.** Changed something relevant? Update `docs/11-decisions.md` and the topic doc.

## How to respond in this project

- Be direct and give a recommendation, not an exhaustive list.
- Always distinguish: **decision**, **proposal**, **verified fact**, **unverified** and **open**.
- Real product doubt → ask the team. Doubt that code or docs can answer → answer it yourself.
