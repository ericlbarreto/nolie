# api/

The server: receives events from the wristband and feeds the dashboard. Design and rationale: [`../docs/19-api-design.md`](../docs/19-api-design.md).

| Subfolder | Owner | What |
|---|---|---|
| `alerts/` | Eric | Fall and alarm logic, escalation to the family |
| `voice/` | Mateus | Audio, speech to text, health insights, voice agent |

## What exists (a minimal skeleton)

- `GET /health`
- WebSocket: `/ws/device` (wristband events), `/ws/dashboard` (live messages), `/ws/phone` (location)
- An in-memory event bus in `src/services/bus.ts`
- Tests in `test/ws.test.ts` (a fall from a fake wristband reaches a fake dashboard)

Not built: authentication, database, audio, REST routes, alert logic, the voice pipeline.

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

## Notes

- `pnpm install` may print `ERR_PNPM_IGNORED_BUILDS` for `esbuild`. pnpm blocks install scripts by default. The tools (`tsx`, `vitest`) work without it, so **do not approve it unless something breaks**.
- The message shapes come from [`../shared`](../shared/README.md) and are **drafts**.
