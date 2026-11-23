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
| `/config/:userId` | Settings of a caregiver (`userId` is the caregiver id, e.g. `cg_maria`; `/config` goes to the one set by `VITE_CAREGIVER_ID`). Tab **Perfil** (name, e-mail, phone, relation) and tab **Apps** (Google Agenda card). `?tab=apps` opens the second one. Needs the API |

## Data today

**`/agente` can read the real data** of the active-listening API: set `VITE_API_URL` (see `.env.example`) and the screen shows the messages ("recados") and tasks from the server, refreshes on its live message and sends "Eu cuido disso", "Pedir para alguém", "Perguntar no grupo" and "Marcar como feito" back. With `VITE_API_URL` unset it keeps its fixtures and needs no server. The Insights card and the conversations still use fixtures. Clicking the caregiver's name (top right) opens the **settings page** `/config/:userId`: tab **Perfil** (edit name, e-mail, phone and relation; saved on the server) and tab **Apps** (the **Google Agenda** card: connect, test, switch account, disconnect). `VITE_CAREGIVER_ID` says which caregiver is editing (default `cg_maria`; there is no login yet). The task card shows the price offers the agent found, with their source and time, and the messages link to the Google event and the `.ics`. Details: [`../docs/27-active-listening-api.md`](../docs/27-active-listening-api.md).

```bash
cd web && VITE_API_URL=http://localhost:4000 ./node_modules/.bin/vite     # the API must run with WEB_ORIGIN=http://localhost:5173
```

The other screens use synthetic fixtures (`src/features/*/data.ts`). The demo state (alert active / resolved) lives in `src/lib/demo-store.ts` and is shared across tabs of the same browser, so "Simular queda" on `/pulseira` turns on the alert on `/painel`. The other screens are not connected to `api/` yet; the wristband does not read the motion sensor or the microphone yet (`useFallSensor` is a stub).
