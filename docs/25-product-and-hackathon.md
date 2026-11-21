# 25. Product overview and hackathon

> Status: **[Decision]** by Robério unless marked otherwise. Source: the Claude document "Nolie — visão do produto" (2026-11-14), brought into the repo on 2026-11-21 and updated with the decisions of that day (`11-decisions.md`, D12 to D16). Last updated: 2026-11-21. Owner: Robério.
> Detail of each feature, the screens and the front-end architecture: [`26-features-and-frontend.md`](26-features-and-frontend.md).

## The problem and the idea

Nolie is a wristband that detects when an elderly person falls and makes sure someone in the family finds out and comes to help. The name comes from **"long lie"**: the time an elderly person spends on the floor after a fall, unable to get up or call for help.

The idea comes from the team: the grandfather of one of us is very old and needs care. Falls of elderly people cause about 150 thousand hospital admissions a year in Brazil, at an estimated cost of R$ 260 million to the SUS ([IFPE, 2026](https://sol.sbc.org.br/index.php/encompif/article/view/43062)). *[Unverified by the repo: figure from the cited paper.]*

We compete in [Hack Brasil 2026](https://hackbrasil.com/), track **Saúde & bem-estar**.

## Why fall detection alone is not enough

Fall detection is a commodity. Apple Watch and Galaxy Watch do it, and many university projects do the same with an ESP32 and an accelerometer. If Nolie is only "detect a fall and send a WhatsApp", the jury will see a student project.

Our difference has two fronts, with AI at the centre: **what happens after the fall**, and **an agent that follows the person day to day**.

- **Fewer false alarms.** The AI checks with the person whether they are fine before alarming the family.
- **Nobody stays on the floor without an answer.** An agent escalates the alert until someone confirms they saw it, instead of sending one message and hoping.
- **An agent that organises the care.** The wristband listens to the person all the time (D13). The agent understands what they say, acts, tells the family and gathers reports, appointments and medication in one place, with practical help for each.

Pitch line: **"ninguém fica sozinho no chão"** (nobody is left alone on the floor).

## Features

Nolie has five features. The first four are the core of the demo; feature 4 weighs as much as the fall in the pitch.

1. **AI triage after a fall**: the wristband asks on screen whether the person is fine and the AI understands the answer.
2. **Agentic escalation**: WhatsApp, a phone call and guidance to call the SAMU (192), until someone confirms.
3. **Caregiver dashboard**: wristband status, active alert, the person's day, the agent summary and the week's insights.
4. **Family agent and insights**: the person talks near the wristband, the agent acts and the family sees everything organised: tasks with one owner each, messages by day and by week, practical help, and insights that cross what the person said with what the wristband measured.
5. **Unusual routine alert**, if there is time.

```mermaid
flowchart LR
  A[Possible fall] --> B["Wristband asks: Você está bem?"]
  B -->|"Estou bem" or a calm answer| C[Recorded only, no alarm]
  B -->|No answer or asks for help| D[WhatsApp to first caregiver]
  D -->|No confirmation in 2 min| E[AI phone call to next caregiver]
  E -->|No confirmation| F[Guidance to call SAMU 192]
  D -->|Someone confirms| G[Resolved]
  E -->|Someone confirms| G
```

If the person says they are fine, we only record it. If they do not answer or ask for help, the agent follows the chain until someone confirms.

## Hardware: M5StickC Plus2

The [M5StickC Plus2](https://docs.m5stack.com/en/core/StickC-Plus2) is enough for the hackathon; we do not need another device. Full detail: [`02-wristband-hardware.md`](02-wristband-hardware.md).

- **Has:** accelerometer and gyroscope (6 axes), microphone, 1.14" screen, 3 buttons, buzzer, Wi-Fi, Bluetooth and a 200 mAh battery. The watch kit comes with a strap.
- **No speaker.** The buzzer only beeps, so the wristband hears the person but does not talk to them. Triage starts without voice output. *[Open]* buy an M5Stack speaker module (compatibility with the Plus2 to confirm).
- **Wi-Fi only.** In the pitch Nolie is "safety at home". Roadmap: Bluetooth to the person's phone as a second path, local buzzer alarm without internet, offline event queue.
- **Small battery.** The sensor is processed on the wristband; Wi-Fi carries events and a heartbeat. Continuous listening (D13) is the heaviest load on the battery; how it is done is Q21 (`05-voice-and-listening.md`).

## How the jury will test

The jury will **not** have the wristband and is not required to install anything (D12). So the wristband is one of the inputs of the system, and everything after the detection is software that can be tested from a link.

1. **Virtual wristband on the phone.** The juror opens the link on a phone and the page reads the accelerometer through the DeviceMotion API. They drop the phone on a sofa and the same kind of algorithm detects the fall. Needs HTTPS, and one tap on the iPhone to grant permission.
2. **Juror as caregiver.** They enter their own number and receive the WhatsApp message and the AI call. Plan B: push notification or SMS. The number never appears on a public screen.
3. **Scenarios on the dashboard.** Buttons with synthetic data: fall with an answer, fall without an answer, false alarm and morning inactivity, with the signal chart.
4. **Real wristband** in the video (someone falling on a mattress, with the WhatsApp message arriving next to it) and at the in-person final.

For this to work, the wristband and the phone send data to the **same server**, and the backend does not care where the fall came from (`09-architecture-and-data.md`).

## Visual identity

White base, dark purple for text and buttons, and a very light lilac ("paper") for card backgrounds. This applies to the caregiver dashboard, the virtual wristband, the wristband screen and the video.

On the wristband screen and in alerts, text needs high contrast and large type, because the audience is elderly. Light lilac on white usually fails the minimum text contrast, so the brand lilac is used **only** for the logo, the avatar and the wristband.

One font, **Onest**, with few sizes. Status is coloured text, without tags, and there is no sidebar. The entry page uses a photo of an elderly man with the real wristband on his wrist. The logo is the **"Abraço"** (embrace): a dark purple arc embracing a lilac dot, the person. Red is for urgency, green for resolved, amber for "worth keeping an eye on".

The design of the 5 screens is in Paper, file **Nolie**, page **Telas**: Entrada, Pulseira, Painel, Agente and Detalhe do alerta (`17-ui-references.md`). The app is seen as Maria, Seu José's daughter, with her profile at the top of each screen.

## Hack Brasil rules that affect us

Source: the [regulamento](https://hackbrasil.com/regulamento) (last updated 2026-11-18) and the site FAQ, **[Verified]** on 2026-11-21. Times are Brasília (UTC-3).

| Rule | What it means for us |
|---|---|
| Repository created after the opening session (4 Nov, 21h); all commits after that | No fork, no old repo, no copied private code. Firmware started in another repo must be rewritten |
| Repository on **public** GitHub, accessible at least until 15 Dec | **This repo is private today**: make it public before the deadline |
| Synthetic data only in health | The person in the demo is fictional ("Seu José"). Contacts are the team's own numbers |
| No automatic diagnosis | The triage checks and calls someone; it never diagnoses |
| Demo by link, online during the evaluation | Web dashboard + virtual wristband + simulator |
| Video of up to 3 min, no login, in Portuguese or English | Show the real wristband working |
| Submission until **30 Nov, 23h59** | Only the last commit pushed by then is judged. The deadline may be extended, never brought forward |
| Repo freeze for finalists, 30 Nov 23h59 to the final | No commits during the freeze (risk of disqualification). Slides and rehearsals are allowed |
| Jury announced by 30 Nov; finalists on **2 Dec**; confirm attendance by **4 Dec, 23h59** | Plan the trip now |
| In-person final in **São Paulo, 12 Dec**; winners the same day | Every member must be there |

Four criteria with equal weight, 0 to 10 each: **technical execution** (it works and is complete), **technical implementation** (architecture, code quality, technology choices), **impact** on the track's problem and audience, and **communication** (the video online, the presentation at the final). A minimum of 20 of 40 to reach the final; scores restart from zero at the final. Tie-breakers: technical execution, then impact, then the jury majority. So **the demo has to run without failures**.

## Next steps

- [ ] Validate the scope of features 1 to 4 with the team
- [ ] Decide whether to buy the speaker module
- [ ] Choose the WhatsApp (sandbox) and AI call providers (Q3, Q17)
- [ ] Decide how continuous listening works on the real wristband (Q21, Mateus)
- [ ] Make the repository public before 30 Nov
- [ ] Script the 3-minute video

## Sources

- [Hack Brasil 2026 regulamento](https://hackbrasil.com/regulamento)
- [M5StickC Plus2 documentation](https://docs.m5stack.com/en/core/StickC-Plus2)
- [Apple: fall detection on Apple Watch](https://support.apple.com/en-ge/guide/watch/apd34c409704)
- [IFPE: smart wristband for fall detection](https://sol.sbc.org.br/index.php/encompif/article/view/43062)
