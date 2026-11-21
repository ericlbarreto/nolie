import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { deviceMessageSchema } from "@nolie/shared";

// The firmware's host test checks that its message builder produces exactly these lines.
// Here the SAME lines go through the server's schemas, so the wristband and the server cannot drift apart.
const here = dirname(fileURLToPath(import.meta.url));
const lines = readFileSync(join(here, "../../firmware/wristband/test/golden/events.jsonl"), "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "");

describe("messages the firmware builds (golden file)", () => {
  it("has the messages the firmware test expects", () => {
    expect(lines.length).toBe(12);
  });

  it.each(lines.map((line, index) => [index + 1, line] as const))("line %i is accepted by the server schema", (_index, line) => {
    const result = deviceMessageSchema.safeParse(JSON.parse(line));
    expect(result.success, line).toBe(true);
  });

  it("covers every wristband message type of stage 1", () => {
    const types = new Set(lines.map((line) => (JSON.parse(line) as { type: string }).type));
    for (const type of ["fall_detected", "fall_checked", "fall_confirmed", "fall_cancelled", "sos", "heartbeat", "audio_start", "audio_end", "triage_answer", "command_ack"]) {
      expect(types.has(type), type).toBe(true);
    }
  });

  it("a fall's later events point at the first one", () => {
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const detected = parsed[0]!;
    for (const type of ["fall_checked", "fall_confirmed", "fall_cancelled", "audio_start", "triage_answer"]) {
      const message = parsed.find((m) => m.type === type)!;
      expect(message.incident_ref, type).toBe(detected.id);
    }
  });
});
