# 13. Working rules

> How the three of us (and our AI agents) work in parallel. Last updated: 2026-11-18. *[Proposal: adapted from the Mento reference repo.]*

## Principles

1. **Scope first.** `01-scope.md` decides what gets built. Propose changes there before building something new.
2. **Contracts before code.** Areas talk through the shapes in `shared/`. After the first agreement they change only **additively**, with a message to the others and an update to the docs.
3. **Small and shippable.** A thin end-to-end slice (wristband → server → dashboard) beats a perfect part.
4. **Respect the hardware limits** (`02-wristband-hardware.md`). Do not promise features the wristband cannot do.
5. **No over-engineering.** No new service, abstraction or dependency without a concrete need for the demo.

## Language

Repository content in **English**; product content (dashboard, messages, voice) in **pt-BR** *[Proposal P1 in `11-decisions.md`]*.

## Ownership

Each folder has one owner (`14-work-split.md`). **Edit only your folders.** If you need a change elsewhere, send a one-line request to the owner with the exact shape you expect, and keep working against a fake (a fixture or mock) in the meantime.

## Git

- One branch per task: `feat/<area>-<short-name>`, for example `feat/alerts-escalation`.
- Small commits, imperative English messages: `Add fall event schema`.
- Pull and rebase from `main` often; merge early to avoid late conflicts.
- Do not force-push shared branches.
- **Never commit secrets**: Wi-Fi passwords, API keys, tokens, `.env`, `secrets.h`. They are listed in `.gitignore`; check before committing.
- Do not commit raw sensor recordings or audio (`.csv`, `.wav` are ignored).

## Data rules

- Only **fictional or team-member data** in tests and demos. No real elderly person's data without written consent (`10-privacy-lgpd-security.md`).
- Only synthetic data; the UI footer says so ("Dados sintéticos. Não substitui o 192.", D14).

## Testing and demo discipline

- Test the wristband alarm and the full chain (wristband → server → dashboard) every time something changes.
- Falls are simulated **only on soft surfaces**, with someone watching.
- Keep the **"simulate fall"** button working as the demo fallback.
- Rehearse the demo end to end at least twice before the freeze (`15-demo-runbook.md`).

## Working with AI agents

- Start sessions with *"Study the repository"*; the agent follows `AGENTS.md`.
- Tell the agent which area you own and which folders it may edit.
- Ask agents to update the relevant doc in the same change when they alter behaviour or decisions.
- Treat agent output as a draft: run it, test the flow, read the diff.

## Documentation upkeep

- Decision made → `11-decisions.md`.
- Scope changed → `01-scope.md`.
- New term → `12-glossary.md`.
- Hardware fact learned → `02-wristband-hardware.md`.
- Mark claims as **[Decision]**, **[Proposal]**, **[Verified]**, **[Unverified]**, **[Open]** or **[Out of scope]**, and date external facts.
