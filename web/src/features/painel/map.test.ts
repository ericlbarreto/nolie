import { describe, expect, it } from "vitest";
import { applyIncidentUpdate } from "./map";
import { makeIncident, makeOverview } from "./fixtures.test-helpers";

describe("applyIncidentUpdate", () => {
  it("applies incident_updated to the cached overview", () => {
    const o = makeOverview({ active_incident: null });
    const inc = makeIncident({ status: "escalating" });
    expect(applyIncidentUpdate(o, inc).active_incident?.id).toBe(inc.id);
    expect(applyIncidentUpdate(o, makeIncident({ status: "resolved" })).active_incident).toBeNull();
    expect(applyIncidentUpdate(o, makeIncident({ status: "cancelled" })).active_incident).toBeNull();
    expect(applyIncidentUpdate(o, makeIncident({ status: "dismissed" })).active_incident).toBeNull();
  });

  it("clears the card only when the final incident is the one shown", () => {
    const shown = makeIncident({ id: "inc_a" });
    const o = makeOverview({ active_incident: shown });
    expect(applyIncidentUpdate(o, makeIncident({ id: "inc_b", status: "resolved" })).active_incident?.id).toBe("inc_a");
  });
});
