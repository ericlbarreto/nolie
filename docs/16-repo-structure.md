# 16. Repository structure

> Status: **[Decision]** for the layout (2026-11-18), **[Proposal]** for the tooling. Last updated: 2026-11-21.
> A deliberately **simple** version of the Mento reference repo's monorepo: three people, one hackathon.

## Layout

```
nolie/
├─ web/          Vite + React front end: dashboard, agent, virtual wristband (Robério)
├─ api/          Server: receives wristband events, feeds the web
│  ├─ alerts/      fall and alarm logic, escalation                     (Eric)
│  └─ voice/       voice agent notes and the dev lab pages (lab/); the code is in api/src/voice/   (Mateus)
├─ firmware/     Program that runs inside the wristband                 (Eric)
├─ shared/       Agreed data shapes (contracts)                         (shared)
├─ docs/         Numbered product documentation
└─ README.md  AGENTS.md  CLAUDE.md  .gitignore
   package.json  pnpm-workspace.yaml  tsconfig.base.json
```

## What each folder is

| Folder | Plain meaning |
|---|---|
| `web/` | The website the family and caregivers see |
| `api/` | The server: the brain that receives events and talks to the web |
| `api/alerts/` | The part of the server that decides what to do on a fall or SOS |
| `api/voice/` | The part of the server that handles audio, speech and the extracted health notes |
| `firmware/` | The code that runs inside the wristband |
| `shared/` | The agreed formats of events, alerts and records, so nobody has to guess |
| `docs/` | Product documentation |

## Rules

1. `web/` contains **no server code** and never reads secrets. It talks to `api/` over HTTP and WebSocket.
2. `api/alerts/` and `api/voice/` do not edit each other's files; they talk through the shapes in `shared/`.
3. `firmware/` talks to the server only through the events and commands in `shared/` (`09-architecture-and-data.md`).
4. **Secrets are never committed** (`.env`, `secrets.h`; see `.gitignore`).
5. Sensor recordings and audio are not committed (`.csv`, `.wav` are ignored).

## Tooling *[Proposal]*

A **pnpm workspace** (`pnpm-workspace.yaml`) with two packages today: `api/` (`@nolie/api`) and `shared/` (`@nolie/shared`). `web/` joins the workspace when Robério creates it (add `"web"` to `pnpm-workspace.yaml`).

Installed on 2026-11-18 (versions resolved by pnpm 12.16.1, Node 24.20.0 on Eric's machine; `engines` says `>=22`):

| Package | Version | Used for |
|---|---|---|
| `fastify` | ^5.12.8 | Server |
| `@fastify/websocket` | ^11.3.7 | WebSocket endpoints (built on `ws`) |
| `@fastify/cors` | ^11.4.3 | CORS for the dashboard |
| `zod` | ^4.6.7 | Validation and shared shapes |
| `typescript` | ^7.0.2 | Type checking (`pnpm typecheck`) |
| `tsx` | ^4.23.15 | Running TypeScript directly |
| `vitest` | ^5.1.0 | Tests (`pnpm test`) |
| `ws`, `@types/ws`, `@types/node` | ^8.23.0, ^8.18.2, ^26.6.6 | WebSocket client for tests, types |

Firmware is Arduino C++ with the Arduino CLI (`02-wristband-hardware.md`). `web/` uses Vite + React (D15, `26-features-and-frontend.md`).

## Growing later

If the project outgrows this layout, split `api/alerts/` and `api/voice/` into separate packages and add a monorepo workspace, as the Mento repo did. Not needed for the hackathon.

## Open

- **[Open]** The `api/` skeleton and **draft** `shared/` contracts were created on 2026-11-18 (Q8 in `11-decisions.md`); the team still has to confirm the shapes.
- **[Open]** Pin the Node version (for example with `.nvmrc`).
