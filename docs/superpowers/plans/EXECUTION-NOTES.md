# Execution notes (S0 task 1, P1, P2, P3 tasks 1-5, P4)

Executed on branch `feat/incident-system` with a fresh subagent per task, a review after each task, a broad final review and one fix wave. Verified at the end: API 184 tests with `MONGO_MEMORY=1`, `pnpm -r typecheck` clean, firmware host tests passing, both sketch variants and the S0 spike compile.

## Not run (needs the physical wristband)
- P3 Task 6 (on-device checks) and the serial path of `firmware/tools/bench.py`.
- S0 Tasks 2 and 3 (run the spike, listen, apply the decision).

## Where the code deviates from the plan text (decided during execution)
- Mongo `replaceIncident` replaces the whole document (the plan merged with `$set`).
- `mongoose.syncIndexes()` runs after connect, before serving.
- `Repository.forgetDeviceEvent`: the dedupe row is forgotten when handling throws, so a resend is processed. The stored incident is published before `onEffect`; `onEffect` errors are logged, not rethrown.
- `Repository.listEscalatingWithoutEscalation` + `tick()` restart escalations that were confirmed but never started.
- A new fall that races a closing incident opens a new incident.
- Conductor: no policy or no steps also shows the SAMU 192 guidance at once. `recordReply` only records the reply; the dev route acknowledges.
- Firmware protocol builders return an empty string for an invalid id or an overflow (ids are `[A-Za-z0-9_-]{1,64}`); `audio_start` may omit `incident_ref`. The outbox never evicts an event for a heartbeat, ignores duplicate ids, clamps capacity to 1. An invalid DEVICE_ID or boot id turns server features off but never stops the local alarm.
- Clip: 35 s record deadline, explicit mic check, a disconnect aborts the clip without `audio_end`.
- Empty `DEMO_TOKEN`, `MONGODB_URI`, `LOCATION_TOKEN` mean unset; a warning is logged when `DEMO_TOKEN` is unset.
- Detector host tests were widened from 28 to 75 checks (the calibration recording was lost, so these are the only regression net).

## Open decisions (not fixed; owner / spike S0)
1. **The local alarm is silent whenever a clip records** (Wi-Fi up): `clip.cpp` ends the speaker for the 30 s clip, which covers the whole cancel window. `PAUSE_BEEPS_WHILE_RECORDING` is cosmetic. Options: screen-only alarm, start the clip after the cancel window, shorter clip, or gate `Speaker.end()` by what S0 shows.
2. **A stuck non-final incident absorbs later falls** (acknowledged but never resolved, or a wristband reboot between `fall_detected` and confirm/cancel). Options: repeat window, SOS/repeat restarts escalation, server watchdog.
3. **Wristband buttons**: in ALARM any press of A cancels (a held SOS gesture cancels its own alert); in SENT the detector stays off until A is pressed.
4. **Detector**: a strong second impact during the 2 s check is swallowed (characterized in a test).
5. **`/ws/device` is unauthenticated** (the device already sends a token); do it before a demo on a shared network. The seed also runs on every start and overwrites the policy.
6. Real channels (P7) must re-check `escalating` before `adapter.send` and record a late result (a late result is currently discarded). **Planned in P7 Task 2** (written and tested on a draft, not yet applied to the code).
