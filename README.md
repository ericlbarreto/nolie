# Nolie

**A wristband that watches over elderly people at home: it detects falls, raises an alarm, tells the family, and (planned) listens for what the person says to help track pain, medication and symptoms.**

> **Status:** hackathon prototype. Not a product in production, not a medical device. No customers, no efficacy study. Everything marked *[Proposal]* or *[Open]* in `docs/` is still to be confirmed by the team.

## Why

Elderly people often live alone, and nobody notices when they fall or how they have been feeling. Nolie puts a small device on the wrist that **stays with the person all the time**, so the family hears about a fall right away and gets a record of the person's health over the month.

## What it does (see `docs/01-scope.md` for what is Must / Should / Nice)

- **Fall detection** on the wristband (motion sensor), with an alarm and a time window to cancel a false alarm.
- **SOS button** on the wristband.
- **Alerts to the family**: dashboard, message and (planned) an AI agent that phones them.
- **Active listening** (planned): detects calls for help and extracts pain, medication and symptoms from what the person says.
- **Health reports** (planned): a monthly summary the family can take to the doctor.
- **Location** (partial): which room of the house, using Wi-Fi signals. Outdoors needs extra hardware.

## Hardware (prototype)

**M5Stack M5StickC Plus2**: ESP32 with Wi-Fi, motion sensor (IMU), microphone, passive buzzer, 3 buttons, small screen and a 200 mAh battery. **No GPS, no cellular, no speaker** (only beeps). See `docs/02-wristband-hardware.md`.

## Try it without the wristband

Everything is built for the wristband. To test without one, a phone can **simulate the wristband** (`/pulseira`): it listens and detects a fall the same way, and the alert reaches the dashboard. For judges, **evaluator mode** (`ONBOARDING_REQUIRED=1`) gives each person their own Seu José after a WhatsApp check. Setup: [`docs/setup/2026-11-29-onboarding-meta-twilio.md`](docs/setup/2026-11-29-onboarding-meta-twilio.md).

## Repository layout

```
web/        Front end: family dashboard and alerts          (Robério)
api/        Server: receives wristband events, feeds the web
  alerts/     Fall and alarm logic, escalation              (Eric)
  voice/      Audio, speech and health insights             (Mateus)
firmware/   Program that runs inside the wristband          (Eric)
shared/     Agreed data shapes (contracts) used by everyone
docs/       Product documentation (numbered)
```

## Run the API

Requires Node 22 or newer and pnpm.

```bash
pnpm install
```

```bash
pnpm dev:api
```

More in [`api/README.md`](api/README.md) and [`docs/19-api-design.md`](docs/19-api-design.md).

## Documentation

- **AI agents:** read [`AGENTS.md`](AGENTS.md), then say *"Study the repository"*.
- **People:** start with [`docs/00-product-vision.md`](docs/00-product-vision.md), then [`docs/01-scope.md`](docs/01-scope.md). Full index: [`docs/README.md`](docs/README.md).

## Principles

- **Report, never diagnose.** Nolie records and summarizes what the person says and does; it never states a medical diagnosis.
- **The family decides.** The system alerts and suggests; people make the decisions.
- **Privacy first.** Audio and health data of elderly people are sensitive. See [`docs/10-privacy-lgpd-security.md`](docs/10-privacy-lgpd-security.md).
- **Say what is verified.** Every claim in the docs is labelled as decision, proposal, verified, unverified or open.

## Team

| Person | Area |
|---|---|
| Robério | Front end |
| Eric | Fall detection and alarms (wristband firmware and alert logic) |
| Mateus | Voice (listening, speech, insights) |
