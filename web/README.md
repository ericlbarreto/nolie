# web/

Front end (Vite + React + React Router + TanStack Query + Tailwind, D15): the entry page, the virtual wristband, the caregiver dashboard, the alert detail and the family agent. **Owner: Robério.**

Screens, stack and folders: [`../docs/26-features-and-frontend.md`](../docs/26-features-and-frontend.md). Design: Paper file "Nolie", page **Telas** (`../docs/17-ui-references.md`); tokens in `src/index.css`.

Rules: no server code in this folder; talk to `api/` over HTTP and WebSocket using the shapes in `../shared/`.

## Run

From the repository root, once: `pnpm install`. Then:

```bash
cd web && ./node_modules/.bin/vite
```

Opens on http://localhost:5173. (`pnpm --dir web dev` also works once pnpm's build-script approval for `esbuild` is settled.)

## Routes

| Route | Screen |
|---|---|
| `/` | Entrada (QR code to open the wristband on a phone) |
| `/pulseira` | Virtual wristband. "Simular queda" and "Simular fala" drive the demo |
| `/painel` | Caregiver dashboard. `?estado=alerta` or `?estado=tudo-bem` forces a state |
| `/alerta/:id` | Alert detail. `?estado=andamento` or `?estado=resolvido` forces a state |
| `/agente` | Family agent, with the conversation modal |

## Data today

All screens use synthetic fixtures (`src/features/*/data.ts`). The demo state (alert active / resolved) lives in `src/lib/demo-store.ts` and is shared across tabs of the same browser, so "Simular queda" on `/pulseira` turns on the alert on `/painel`. Not connected to `api/` yet; the wristband does not read the motion sensor or the microphone yet (`useFallSensor` is a stub).
