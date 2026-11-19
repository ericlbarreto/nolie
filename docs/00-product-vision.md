# 00. Product vision

> Status: draft from the team conversation. Last updated: 2026-11-18.

## What Nolie is

**Nolie** is a wristband for elderly people who live at home. It stays on the wrist all the time and does three jobs:

1. **Protects**: detects a fall, sounds an alarm, and tells the family immediately (dashboard, message and, planned, an AI agent that phones them).
2. **Listens** *(planned)*: catches calls for help and records what the person says about pain, medication and symptoms.
3. **Reports** *(planned)*: turns a month of what the person said and did into a summary the family can take to the doctor.

## Who it is for

- **The elderly person** wearing it, who does not need to use a phone or an app.
- **The family and caregivers**, who get the alerts and the reports.

## The problem

- An elderly person who falls at home may lie there for a long time before anyone notices. *[Hypothesis: widely reported; not sourced in this repo yet.]*
- Elderly people do not look after themselves in the same way, and relatives cannot write down everything they say. A doctor visit a month later relies on memory.
- A message to the family is easy to miss. **A phone call is the most active way to alert someone** *[Proposal from the team conversation]*.

## Thesis

> The wristband is the one object that is always with the person, so it can both protect them (falls) and understand them (what they say), and turn that into information the family and the doctor can use.

## Context numbers (Brazil)

- About **32.1 million** people are 60 or older (Censo 2022, IBGE) and about **5.7 million** older people live alone *[Verified from IBGE-based news sources, see `18-research-log.md`]*.
- About **78% to 80%** of older people have their own mobile phone (PNAD TIC, 2024 and 2025; figures come from news coverage, not from the original IBGE tables) *[Unverified at the source]*. Having a phone does not mean carrying it, which is one reason for a wristband.

## What it is NOT

- **Not a medical device** and **not a diagnosis tool**. It reports what was detected or said. *[Decision proposed; see `10-privacy-lgpd-security.md`.]*
- **Not a GPS tracker** in the prototype. The wristband has no GPS and no cellular (`02-wristband-hardware.md`).
- **Not a replacement for emergency services.**
- Not certified by any authority. There are no customers and no efficacy study.

## Open questions

- **[Open]** Final product name spelling and branding. The team calls it **Nolie**.
- **[Open]** Is the first target the elderly person's family (B2C) or care homes and clinics? The conversation mentions family.
