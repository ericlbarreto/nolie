# 16. Repository structure

> Status: **[Decision]** for the layout (2026-11-18), **[Proposal]** for the tooling. Last updated: 2026-11-18.
> A deliberately **simple** version of the Mento reference repo's monorepo: three people, one hackathon.

## Layout

```
nolie/
├─ web/          Next.js front end: family dashboard                    (Roberto)
├─ api/          Server: receives wristband events, feeds the web
│  ├─ alerts/      fall and alarm logic, escalation                     (Eric)
│  └─ voice/       audio, speech, insights, voice agent                 (Mateus)
├─ firmware/     Program that runs inside the wristband                 (Eric)
├─ shared/       Agreed data shapes (contracts)                         (shared)
├─ docs/         Numbered product documentation
└─ README.md  AGENTS.md  CLAUDE.md  .gitignore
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

TypeScript for `web/`, `api/` and `shared/`; Next.js for the front end; Fastify for the server; Zod for the shared shapes. Firmware in Arduino C++ with the Arduino CLI (`02-wristband-hardware.md`). Exact versions are decided when the skeletons are created.

## Growing later

If the project outgrows this layout, split `api/alerts/` and `api/voice/` into separate packages and add a monorepo workspace, as the Mento repo did. Not needed for the hackathon.

## Open

- **[Open]** Who creates the `api/` skeleton and the first `shared/` contracts (Q8 in `11-decisions.md`).
- **[Open]** Package manager and Node version.
