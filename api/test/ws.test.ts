import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
let base: string;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function open(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function nextMessage(ws: WebSocket): Promise<unknown> {
  return new Promise((resolve) => {
    ws.once("message", (data) => resolve(JSON.parse(data.toString())));
  });
}

beforeEach(async () => {
  app = await buildApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  base = `ws://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await app.close();
});

describe("api", () => {
  it("answers the health check", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("delivers a fall from the wristband to the dashboard", async () => {
    const dashboard = await open(`${base}/ws/dashboard`);
    const device = await open(`${base}/ws/device`);
    await sleep(50);

    const received = nextMessage(dashboard);
    device.send(
      JSON.stringify({ type: "fall_confirmed", device_id: "wristband-001", impact_g: 8.9 }),
    );

    const message = (await received) as {
      source: string;
      received_at: string;
      event: { type: string; device_id: string };
    };
    expect(message.source).toBe("device");
    expect(message.event.type).toBe("fall_confirmed");
    expect(message.event.device_id).toBe("wristband-001");
    expect(Number.isNaN(Date.parse(message.received_at))).toBe(false);

    dashboard.close();
    device.close();
  });

  it("acknowledges an event that has an id", async () => {
    const device = await open(`${base}/ws/device`);
    const reply = nextMessage(device);
    device.send(JSON.stringify({ type: "sos", id: "evt_1", device_id: "wristband-001" }));
    expect(await reply).toEqual({ type: "ack", id: "evt_1" });
    device.close();
  });

  it("answers an invalid message with an error and keeps the connection open", async () => {
    const device = await open(`${base}/ws/device`);

    const first = nextMessage(device);
    device.send("not json");
    expect(await first).toEqual({ type: "error", message: "invalid JSON" });

    const second = nextMessage(device);
    device.send(JSON.stringify({ type: "unknown_thing", device_id: "x" }));
    expect(await second).toEqual({ type: "error", message: "invalid event" });

    expect(device.readyState).toBe(WebSocket.OPEN);
    device.close();
  });

  it("delivers the phone location to the dashboard", async () => {
    const dashboard = await open(`${base}/ws/dashboard`);
    const phone = await open(`${base}/ws/phone`);
    await sleep(50);

    const received = nextMessage(dashboard);
    phone.send(
      JSON.stringify({
        type: "location",
        lat: -8.0476,
        lng: -34.877,
        accuracy_m: 12,
        captured_at: "2026-11-18T14:32:10.000Z",
      }),
    );

    const message = (await received) as { source: string; event: { type: string; lat: number } };
    expect(message.source).toBe("phone");
    expect(message.event.type).toBe("location");
    expect(message.event.lat).toBeCloseTo(-8.0476);

    dashboard.close();
    phone.close();
  });
});
