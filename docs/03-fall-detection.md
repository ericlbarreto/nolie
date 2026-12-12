# 03. Fall detection

> Status: firmware **v2**, calibrated on **one** recording. **[Verified]** on our unit in a live test by Eric ("works well"); **[Unverified]** beyond one person and four simulated falls. Last updated: 2026-11-18. Owner: Eric.

## Where the code is

At the time of writing the firmware lives in `pulseira-queda/` on Eric's machine (`fall_detector/fall_detector.ino`, a recorder sketch for collecting data, and a sensor test). It is meant to move into `firmware/` of this repo. **[Open]** when to move it.

## How it works (v2)

1. **Monitor** the accelerometer at about 100 Hz. Compute the total acceleration `|a|` in g (about 1.0 g at rest).
2. **Trigger** on an impact:
   - a **strong** impact: `|a|` ≥ **7.5 g**, on its own; or
   - a **medium** impact: `|a|` ≥ **5.0 g** preceded by **free fall** (`|a|` < 0.6 g for at least 150 ms within the previous 600 ms).
3. **Wait 1 s**, then **observe 2 s**. Measure the mean of `|a| − 1` (call it MAD) and the median gyroscope rate.
4. If the person is **not vigorously active** (MAD < 0.30 g **and** median gyro < 250 °/s) → **alarm**. Otherwise → false alarm, back to monitoring. Small movements (breathing, adjusting the body) are tolerated.
5. **Alarm**: beeps, red flashing screen, 5 s countdown. Button A cancels; if nobody cancels, the alert is sent (`04-alarms-and-escalation.md`).

Buttons: **A** cancels the alarm (hold 1.5 s = SOS); **B** simulates a fall for demos and tests.

## The recorded data (basis of the thresholds)

> **Later tests.** After this first session the team tested the prototype at home: 50+ falls tested, 95%+ detected, 20–30% false alarms, with 5 elderly people of 3 families (the numbers on the landing and in the pitch deck). Team tests, not an independent study.

> **The raw recording was not kept** (it was saved in a temporary folder that was later cleaned). The numbers below come from the analysis made at the time. The detector is now covered by host tests on synthetic scenarios (`docs/superpowers/specs/2026-11-19-fall-incident-system-design.md`, section 11); recording a new session with the recorder sketch (`pulseira-queda/recorder`) is a later task.

One session, one person, 9 marked phases, about 230 s at about 110 Hz. The sensor was in the hand or on the wrist *[Open: not recorded which]*; falls were simulated onto a mattress or cushions.

| Situation | Peak `|a|` |
|---|---|
| Normal use, swinging the arm, sitting, standing, putting the device down | up to **2.6 g** |
| **Taps** on the device and light knocks on a table | up to **6.9 g** (many above 3 g) |
| **Simulated falls** (4) | **8.2 to 12.5 g** |

Post-impact movement in the 1 to 3 s window: still falls had MAD ≈ 0.01 g and median gyro under 10 °/s; one fall where the person moved afterwards had MAD 0.20 g and gyro 160 °/s. During everyday activity (typing, arm swinging) MAD reached 0.18 to 0.52 g and gyro 100 to 300 °/s.

## Why v2 replaced v1

v1 used a 3 g impact threshold and a near-zero movement check. Taps reached 3 to 7 g, so **any small knock triggered it**, and the movement check was too strict for natural behaviour. v2 raised the impact threshold above the taps and relaxed the stillness check.

## Known limits

- **Tuned and checked on the same data.** An offline replay of the recording with the v2 rules triggered on all 4 falls and on none of the everyday movements, but that is **not independent validation** *[Unverified generalization]*.
- **One person, four falls, soft surface.** Real falls vary a lot (onto a hard floor, a fall caught by the arm, sitting down hard).
- **A fall softer than 5 g**, or one without a clear free-fall phase, may not trigger.
- **A person who moves a lot after falling** is treated as recovered and not alerted.
- **Wrist placement** adds noise; test with the device strapped on.
- Sampling is about 100 Hz; very short impacts may be under-sampled.
- Not clinically validated. Not a medical device.

## Next steps *[Proposal]*

1. Record more sessions: several people, falls in different directions, with the device **strapped on the wrist**, plus a longer log of everyday movement.
2. Re-tune the thresholds on a training set and check on a separate test set.
3. Send events over Wi-Fi and log them for tuning. The fields to send (impact, free-fall time, trigger, the stillness check, thresholds version) and the 30 s audio clip are in `24-api-contract-draft.md`.
4. Make thresholds adjustable remotely from the dashboard.

## Ethics of testing

Simulated falls only on soft surfaces and with someone watching. Nobody should be hurt to collect data.
