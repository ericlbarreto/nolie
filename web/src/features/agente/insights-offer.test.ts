import { describe, expect, it } from "vitest";
import { appointmentOffer } from "./live";

const next = { id: "ap_1", starts_at: "2026-11-26T18:00:00Z", label: "quinta, 15h", place: null, noted: ["Tontura"] };

describe("appointmentOffer", () => {
  it("offers nothing without an appointment or a highlight", () => {
    expect(appointmentOffer(null, "Tontura")).toEqual({ kind: "none" });
    expect(appointmentOffer(next, undefined)).toEqual({ kind: "none" });
  });
  it("offers the button when the highlight is not noted yet", () => {
    expect(appointmentOffer(next, "Dor")).toEqual({ kind: "add", label: "quinta, 15h", appointmentId: "ap_1" });
  });
  it("shows the check when already noted", () => {
    expect(appointmentOffer(next, "Tontura")).toEqual({ kind: "noted", label: "quinta, 15h" });
  });
});
