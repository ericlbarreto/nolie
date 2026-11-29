import { describe, expect, it } from "vitest";
import { boundsOf, isLocated } from "./map-points";

describe("boundsOf", () => {
  it("returns null without points", () => expect(boundsOf([])).toBeNull());
  it("spans every point", () =>
    expect(boundsOf([{ lat: -8.05, lon: -34.9 }, { lat: -8.06, lon: -34.88 }, { lat: -8.04, lon: -34.91 }])).toEqual([[-8.06, -34.91], [-8.04, -34.88]]));
});

describe("isLocated", () => {
  it("needs both coordinates", () => {
    expect(isLocated({ name: "A", lat: 1, lon: 2 } as never)).toBe(true);
    expect(isLocated({ name: "A", lat: 1 } as never)).toBe(false);
  });
});
