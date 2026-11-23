# api/voice/

Audio, speech and health insights. **Owner: Mateus.**

The code lives in [`../src/voice/`](../src/voice) (so it is part of the TypeScript build). This folder holds:

- `lab/`: static pages of the **development lab** (a simulated wristband that listens, and a caregiver panel). Served by the API when `DEV_ENDPOINTS=1`: `http://localhost:4000/voice-lab/real` shows the simulated wristband next to the **real web app** (`WEB_ORIGIN`); `/voice-lab/demo` shows it next to the older test panel.

**What it is, how it works, the routes, the data, the providers, the limits and the decisions are in [`../../docs/27-active-listening-api.md`](../../docs/27-active-listening-api.md).**

Quick start (the module turns on when `MONGODB_URI` is set):

```bash
cd api && set -a && source .env.voice && set +a && npx tsx src/server.ts   # keys in api/.env.voice (git-ignored)
cd api && npx tsx tools/fake-listener.ts demo --confirm                    # a pretend wristband that "hears" phrases
```

Read [`../../docs/10-privacy-lgpd-security.md`](../../docs/10-privacy-lgpd-security.md) before storing any transcript. Audio is never stored.
