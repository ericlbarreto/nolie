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

## P7, P5, P8 and P6 (executed 2026-11-21)

P7 tasks 1 to 7 were applied from the plan; P5, P8 and P6 tasks 1 to 5 were executed by subagents (one per task, each reviewed), then a broad review and one fix wave. 308 API tests pass with MongoDB, the typecheck is clean, the firmware host tests pass (detector 75, outbox 63, protocol 68) and both variants of the sketch compile. **Not run:** P7 task 8 (Twilio and Meta accounts), P6 task 6 (the wristband), and the S0 and P3 on-device checks.

Deviations from the plans as written (the plans' code blocks were not edited):
- **P6 task 3, step 12:** the old text ends in the middle of a line (`async caregiverAction(`); it was applied as a prefix of the one-line signature.
- **P6 task 3:** `attachClip` now returns the incident, which broke `api/test/ws-ack-contract.test.ts` (`mockImplementation(() => gate)`); fixed with `gate.then(() => undefined)`. The plan replay had masked this because it checked only the last command of a multi-line step.
- **Fix wave after the final review** (applied on top of the plans): the visor now reads every new timeline entry (an ack with a step still pending used to be lost); the wristband sends a heartbeat right after each connect so commands are not left waiting up to 60 s, and clamps command seconds; `PUT escalation-policy` needs at least one step; the message text for the wristband is ASCII only; the location age is computed at send time; `CommandBus` drops empty entries; the timeline refuses impossible dates; `docs/24-api-contract-draft.md` updated.

Open items found by the reviews (not fixed):
- `/ws/phone` locations are only forwarded to dashboards, not stored, so only `POST /api/persons/:id/location` reaches the incident.
- The visor can, in theory, send two quick updates out of order; its per-incident counters are never pruned.
- Triage still runs on an incident that was already cancelled or closed (advisory, but the result sits on a closed timeline).
- No MongoDB round-trip test for the new `triage` and `location` fields (they are stored as Mixed with Dates).
- Holding A for 1.5 s right after answering "estou bem" in monitoring sends an SOS, and B means "simulate a fall" in monitoring but "preciso de ajuda" in the alarm: worth a look on the real wristband.
- The WhatsApp template body for the fall alert should read well with a place such as "ultima localizacao do celular, ha 3 min https://..." in `{{2}}`.

## Location: address, not room (2026-11-23)

Decision (Eric): the system must not name a room, because nothing in the product knows it (the wristband has no GPS and there are no room sensors). `IncidentLocation.room` became `address`: the phone's last location (with its age and a map link) when it is recent, otherwise the person's **registered home address** ("no endereço cadastrado: ..."), otherwise "local desconhecido". `Person.rooms` is kept as data but no longer used in messages. `DayTimeline` items carry `address` instead of `room` (contract change for the web). The seed address is demo data.

## Real channels on a trial account (2026-11-23)

- **Twilio call**: a trial refuses inline `Twiml` and any parameter beyond `To`, `From`, `Url`, `StatusCallback`. The adapter sends `Url` and Twilio fetches the script at `POST /api/webhooks/twilio/voice/twiml`. The trial proxy (`TwilioProxy`) sends no `X-Twilio-Signature`, so `TWILIO_ALLOW_UNSIGNED=1` (default `0`, trial/demo only) accepts requests with no signature; a wrong signature is still refused. After an upgrade, leave it at `0`.
- **WhatsApp**: the Twilio trial accepts only pre-defined content, so the alert uses the Meta Cloud API (approved template `queda_detectada`). A Twilio WhatsApp adapter (`TWILIO_WHATSAPP_FROM`, free text) exists for a paid account; Meta wins when both are configured.
- Tried against the real Meta test number and the real Twilio trial: the WhatsApp message was delivered and read (receipts arrived signed); the call rang and the script was served. Pressing 1 (`gather`) was not confirmed.
