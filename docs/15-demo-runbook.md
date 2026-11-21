# 15. Demo runbook

> Status: **[Proposal]**. Based on the stage scenario Eric described. Last updated: 2026-11-18.

## The scenario

The presenter wears the wristband on stage and falls (simulated). The audience sees on the projector that Nolie detected it. **Location is not needed**: the dashboard shows a fixed place ("Auditorium") from the registration (`11-decisions.md`, D6).

## Preparation checklist

| When | Check |
|---|---|
| Days before | Wristband flashed with the final firmware; thresholds re-checked **with the wristband strapped on the wrist** (`03-fall-detection.md`) |
| Days before | Dashboard and server working end to end with a fake fall; the **simulate fall** button works on both the wristband and the dashboard |
| Day before | Wristband **fully charged** (200 mAh lasts hours, not days; not measured) and a spare unit if available |
| Day before | Rehearse the whole script twice, including the fallback |
| At the venue, early | **Network**: bring a portable router or use a phone hotspot. The wristband needs **2.4 GHz**; on an iPhone hotspot turn on "Maximize Compatibility". Do not rely on the venue Wi-Fi (login pages and corporate networks do not work with the wristband) |
| At the venue, early | Server running on the laptop on that network; dashboard open on the projector; one **test fall** with the wristband |
| Before going on | Wristband on, "monitoring and online" visible on the dashboard; volume of the laptop sound set (if the dashboard plays an alert sound) |

## Script *[Proposal]*

1. Show the wristband on the wrist and the dashboard "monitoring, online, battery".
2. Fall onto something soft; stay still for a few seconds.
3. The wristband shows "impact, checking" and then the **alarm** with the countdown.
4. Do not cancel. After the countdown the dashboard shows a large red alert with the time and the place.
5. *(If built)* A team member's phone rings with the AI agent's message.
6. *(If built)* The dashboard shows what the person said (pain, medication) on a timeline.

## Fallbacks

| Problem | Fallback |
|---|---|
| The real fall is not detected | Press **button B** (simulate fall) on the wristband, or the **simulate fall** button on the dashboard |
| Wi-Fi fails | The wristband alarm still sounds and shows on its own screen; switch to a **recorded video** of the full chain |
| Server fails | Same recorded video; keep it on the laptop |
| The phone call fails | Show the dashboard alert only; say the call is next |
| Wristband battery dies | Spare unit or the video |

## Rules for honesty

- Say it is a **prototype**: no customers, no efficacy study, not a medical device.
- Say what is simulated (for example, the fall) and what is real.
- Do not claim GPS, outdoor tracking, voice from the wristband, or any diagnosis.
- Use only team members' data and phone numbers on stage.

## Open

- Dates (D16): submission 30 Nov, 23h59; final on 12 Dec in São Paulo; venue and times come by email to finalists. **[Open]** the available network.
- **[Open]** Whether the dashboard should play an alert sound.
