# api/

The server: receives events from the wristband and feeds the dashboard. Design and rationale: [`../docs/19-api-design.md`](../docs/19-api-design.md).

| Subfolder | Owner | What |
|---|---|---|
| `alerts/` | Eric | Fall and alarm logic, escalation to the family |
| `voice/` | Mateus | Audio, speech to text, health insights, voice agent |

## What exists (a minimal skeleton)

- `GET /health`
- WebSocket: `/ws/device` (wristband events), `/ws/dashboard` (live messages), `/ws/phone` (location)
- `POST` and `GET /api/persons/:personId/location`: the phone's last known location over plain HTTP (for an iPhone Shortcut). If the environment variable `LOCATION_TOKEN` is set (at least 8 characters), send `Authorization: Bearer <token>`. A demo-grade secret, not real authentication. See [`../docs/23-phone-connection.md`](../docs/23-phone-connection.md).
- Audio clips after a fall: over `/ws/device` (`audio_start`, binary PCM frames, `audio_end`), then `GET /api/clips/:clipId` and `GET /api/clips/:clipId/audio.wav`. Saved to `data/clips/` (git-ignored; the folder is set by `CLIPS_DIR`), and the last 50 are also kept in memory. See [`../docs/24-api-contract-draft.md`](../docs/24-api-contract-draft.md).
- An in-memory event bus in `src/services/bus.ts`
- Tests in `test/` (a fall from a fake wristband reaches a fake dashboard; the 30 s audio clip; the location routes; the calibrated detector fields): 21 passing

Not built: authentication, database, speech-to-text, the incident REST routes, alert logic, the voice pipeline.

## Run it

From the repository root, once:

```bash
pnpm install
```

```bash
pnpm dev:api
```

The server listens on port 4000 (`PORT`, `HOST` and `WEB_ORIGIN` are the environment variables, read only in `src/config.ts`).

```bash
pnpm test
```

```bash
pnpm typecheck
```

## Escalation demo

The escalation runs on a timer. For a rehearsal, shrink the waits and turn on the development reply route:

```bash
DEV_ENDPOINTS=1 ESCALATION_TIME_SCALE=0.05 pnpm dev:api
```

The development reply route is unauthenticated, so `DEV_ENDPOINTS` must never be enabled in production.

In another terminal send a fall that nobody cancels, and watch the incident:

```bash
pnpm --filter @nolie/api fake confirmed --clip-seconds 2
curl -s http://127.0.0.1:4000/api/persons/person_seu_jose/incidents
```

With `ESCALATION_TIME_SCALE=0.05` the WhatsApp step is sent at once, the call to Pedro about 6 s later, and the SAMU 192 guidance about 12 s after that. To make a caregiver answer (which stops the rest), use the incident `id` from the JSON:

```bash
curl -s -X POST http://127.0.0.1:4000/api/dev/incidents/<id>/simulate-reply -H 'content-type: application/json' -d '{"caregiver_id":"cg_pedro"}'
```

Nothing is really sent: the channels are simulated (`src/alerts/escalation/adapters/simulated.ts`).

## Notes

- `pnpm install` may print `ERR_PNPM_IGNORED_BUILDS` for `esbuild`. pnpm blocks install scripts by default. The tools (`tsx`, `vitest`) work without it, so **do not approve it unless something breaks**.
- The message shapes come from [`../shared`](../shared/README.md) and are **drafts**.
