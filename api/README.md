# api/

The server: receives events from the wristband and feeds the dashboard.

| Subfolder | Owner | What |
|---|---|---|
| `alerts/` | Eric | Fall and alarm logic, escalation to the family |
| `voice/` | Mateus | Audio, speech to text, health insights, voice agent |

The server skeleton (bootstrap, config, wiring) is not created yet. **Who creates it is open** (`../docs/11-decisions.md`, Q8). Architecture: [`../docs/09-architecture-and-data.md`](../docs/09-architecture-and-data.md).
