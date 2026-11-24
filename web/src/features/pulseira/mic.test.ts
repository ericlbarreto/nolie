import { describe, expect, it } from "vitest";
import { micErrorState } from "./mic";

describe("micErrorState", () => {
  it("maps a blocked microphone to denied", () => {
    expect(micErrorState(new DOMException("", "NotAllowedError"))).toBe("denied");
  });
  it("maps a missing device to unavailable", () => {
    expect(micErrorState(new DOMException("", "NotFoundError"))).toBe("unavailable");
    expect(micErrorState(undefined)).toBe("unavailable");
  });
});
