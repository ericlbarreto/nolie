import { randomUUID } from "node:crypto";
import type { NewCommand, ServerCommand } from "@nolie/shared";

/** A command is dropped if the wristband has not confirmed it within this time. */
export const COMMAND_TTL_MS = 60_000;

type Sink = (command: ServerCommand) => void;

/**
 * Commands for wristbands (docs/24-api-contract-draft.md, section 3). A command is sent at once if the
 * wristband is connected, kept until the wristband confirms it or it expires, and sent again when the
 * wristband reconnects. Nothing is kept past its expiry: a "who was told" message that is a minute old is noise.
 */
export class CommandBus {
  private pendingByDevice = new Map<string, ServerCommand[]>();
  private sinks = new Map<string, Sink>();

  constructor(private readonly deps: { clock?: () => Date; ttlMs?: number; newId?: () => string } = {}) {}

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  /** A wristband connected: it gets what is still pending. Returns a function that detaches it. */
  attach(deviceId: string, send: Sink): () => void {
    this.sinks.set(deviceId, send);
    for (const command of this.pending(deviceId)) this.deliver(deviceId, command);
    return () => {
      if (this.sinks.get(deviceId) === send) this.sinks.delete(deviceId);
    };
  }

  enqueue(deviceId: string, command: NewCommand): ServerCommand {
    const ttl = this.deps.ttlMs ?? COMMAND_TTL_MS;
    const full = {
      type: "command",
      id: (this.deps.newId ?? (() => `cmd_${randomUUID().slice(0, 8)}`))(),
      ...command,
      expires_at: new Date(this.now().getTime() + ttl).toISOString(),
    } as ServerCommand;
    this.pendingByDevice.set(deviceId, [...this.pending(deviceId), full]);
    this.deliver(deviceId, full);
    return full;
  }

  /** The wristband confirmed it. Returns false if the id is unknown (already confirmed or expired). */
  ack(deviceId: string, id: string): boolean {
    const before = this.pending(deviceId);
    const after = before.filter((command) => command.id !== id);
    this.store(deviceId, after);
    return after.length !== before.length;
  }

  /** Commands not yet confirmed and not expired (expired ones are forgotten here). */
  pending(deviceId: string): ServerCommand[] {
    const now = this.now().getTime();
    const alive = (this.pendingByDevice.get(deviceId) ?? []).filter((command) => Date.parse(command.expires_at) > now);
    this.store(deviceId, alive);
    return alive;
  }

  /** Keeps the map free of empty entries (an unauthenticated ack for a random id must not grow it). */
  private store(deviceId: string, commands: ServerCommand[]): void {
    if (commands.length === 0) this.pendingByDevice.delete(deviceId);
    else this.pendingByDevice.set(deviceId, commands);
  }

  private deliver(deviceId: string, command: ServerCommand): void {
    try {
      this.sinks.get(deviceId)?.(command);
    } catch {
      // The socket closed under us: the command stays pending and goes out when the wristband reconnects.
    }
  }
}
