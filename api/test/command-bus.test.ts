import { describe, expect, it } from "vitest";
import { newCommandSchema, serverCommandSchema, type ServerCommand } from "@nolie/shared";
import { COMMAND_TTL_MS, CommandBus } from "../src/commands/command-bus.js";

let nowMs = Date.parse("2026-11-21T15:00:00.000Z");
let counter = 0;
const bus = () => new CommandBus({ clock: () => new Date(nowMs), newId: () => `cmd_${++counter}` });
const message = { name: "show_message", args: { text: "Avisamos Maria", seconds: 10 } } as const;

describe("CommandBus", () => {
  it("sends a command at once to a connected wristband, with an id and a 60 s expiry", () => {
    const b = bus();
    const received: ServerCommand[] = [];
    b.attach("w1", (c) => received.push(c));
    const sent = b.enqueue("w1", message);
    expect(received).toEqual([sent]);
    expect(serverCommandSchema.parse(sent)).toMatchObject({
      type: "command",
      name: "show_message",
      args: { text: "Avisamos Maria", seconds: 10 },
      expires_at: new Date(nowMs + COMMAND_TTL_MS).toISOString(),
    });
  });

  it("keeps a command for a wristband that is not connected and sends it on connect", () => {
    const b = bus();
    const sent = b.enqueue("w1", message);
    const received: ServerCommand[] = [];
    b.attach("w1", (c) => received.push(c));
    expect(received).toEqual([sent]);
  });

  it("forgets a command once the wristband confirmed it, and says so for an unknown id", () => {
    const b = bus();
    const sent = b.enqueue("w1", message);
    expect(b.ack("w1", sent.id)).toBe(true);
    expect(b.pending("w1")).toEqual([]);
    expect(b.ack("w1", sent.id)).toBe(false);
    expect(b.ack("w2", "nope")).toBe(false);
  });

  it("never sends a command after it expired", () => {
    const b = bus();
    b.enqueue("w1", message);
    nowMs += COMMAND_TTL_MS + 1;
    const received: ServerCommand[] = [];
    b.attach("w1", (c) => received.push(c));
    expect(received).toEqual([]);
    expect(b.pending("w1")).toEqual([]);
  });

  it("keeps wristbands apart, and a detached wristband gets nothing more live", () => {
    const b = bus();
    const one: ServerCommand[] = [];
    const two: ServerCommand[] = [];
    const detach = b.attach("w1", (c) => one.push(c));
    b.attach("w2", (c) => two.push(c));
    b.enqueue("w1", message);
    expect([one.length, two.length]).toEqual([1, 0]);
    detach();
    b.enqueue("w1", message);
    expect(one).toHaveLength(1);
    expect(b.pending("w1")).toHaveLength(2);
  });

  it("leaves nothing behind for a device that never had a command, and still works for it later", () => {
    const b = bus();
    expect(b.ack("ghost", "nope")).toBe(false);
    expect(b.pending("ghost")).toEqual([]);
    const received: ServerCommand[] = [];
    b.attach("ghost", (c) => received.push(c));
    const sent = b.enqueue("ghost", message);
    expect(received).toEqual([sent]);
    expect(b.ack("ghost", sent.id)).toBe(true);
    expect(b.pending("ghost")).toEqual([]);
    expect((b as unknown as { pendingByDevice: Map<string, unknown> }).pendingByDevice.size).toBe(0);
  });

  it("keeps the command when sending throws (the socket just closed)", () => {
    const b = bus();
    b.attach("w1", () => {
      throw new Error("closed");
    });
    expect(() => b.enqueue("w1", { name: "ring", args: { seconds: 3 } })).not.toThrow();
    expect(b.pending("w1")).toHaveLength(1);
  });
});

describe("command schemas", () => {
  it("accepts a plain message and a ring", () => {
    expect(newCommandSchema.safeParse(message).success).toBe(true);
    expect(newCommandSchema.safeParse({ name: "ring", args: { seconds: 5 } }).success).toBe(true);
  });
  it("refuses text the wristband could not read: quotes, backslashes, line breaks, too long, empty", () => {
    const text = (t: string) => newCommandSchema.safeParse({ name: "show_message", args: { text: t, seconds: 5 } }).success;
    expect([text('di"z'), text("a\\b"), text("a\nb"), text("x".repeat(61)), text("")]).toEqual([false, false, false, false, false]);
    expect(text("João")).toBe(false); // the wristband's font has no accents
    expect(text("Avisamos Maria")).toBe(true);
    expect(newCommandSchema.safeParse({ name: "show_message", args: { text: "oi", seconds: 0 } }).success).toBe(false);
    expect(newCommandSchema.safeParse({ name: "ring", args: { seconds: 31 } }).success).toBe(false);
    expect(newCommandSchema.safeParse({ name: "reboot", args: {} }).success).toBe(false);
  });
});
