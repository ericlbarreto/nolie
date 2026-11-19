# shared/

The **agreed data shapes** (contracts) used by the wristband, the server and the dashboard: events from the wristband, commands to it, alerts, contacts and health records.

Why it exists: it lets three people work in parallel without waiting for each other. Everyone builds against the shape, not against someone else's code.

**Rules**
- Changes are **additive** (new fields or new types), announced to the other two, and reflected in [`../docs/09-architecture-and-data.md`](../docs/09-architecture-and-data.md).
- Nobody edits the shapes alone: send a short message to the others first.

Draft shapes are in `../docs/09-architecture-and-data.md` and `../docs/06-health-insights-and-reports.md`. No code yet.
