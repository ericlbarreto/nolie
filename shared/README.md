# shared/

The **agreed data shapes** (contracts) used by the wristband, the server and the dashboard. It is a package, `@nolie/shared`, written with Zod.

Why it exists: it lets three people work in parallel without waiting for each other. Everyone builds against the shape, not against someone else's code.

## What is in it (drafts)

`src/events.ts`:

| Shape | What |
|---|---|
| `deviceEventSchema` | Events from a wristband: `fall_detected`, `fall_confirmed`, `fall_cancelled`, `sos`, `heartbeat` |
| `phoneLocationSchema` | Location sent by the phone |
| `liveMessageSchema` | What the server pushes to dashboards (`source`, `received_at`, `event`) |

These match [`../docs/09-architecture-and-data.md`](../docs/09-architecture-and-data.md) and are **drafts until the team agrees**.

## Rules

- Changes are **additive** (new fields or new types), announced to the other two, and reflected in the docs.
- Nobody edits the shapes alone: send a short message to the others first.

Use it from another package with `import { deviceEventSchema } from "@nolie/shared"` (add `"@nolie/shared": "workspace:*"` to its dependencies).
