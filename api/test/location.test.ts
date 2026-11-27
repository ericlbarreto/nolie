import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;

afterEach(async () => {
  await app.close();
});

const place = { lat: -8.0476, lng: -34.877, accuracy_m: 12 };

describe("location from the phone over HTTP", () => {
  it("stores the last known location and reports its age", async () => {
    app = await buildApp();
    const post = await app.inject({
      method: "POST",
      url: "/api/persons/seu-jose/location",
      payload: place,
    });
    expect(post.statusCode).toBe(200);

    const get = await app.inject({ method: "GET", url: "/api/persons/seu-jose/location" });
    expect(get.statusCode).toBe(200);
    const body = get.json();
    expect(body.lat).toBeCloseTo(-8.0476);
    expect(body.lng).toBeCloseTo(-34.877);
    expect(body.age_s).toBeGreaterThanOrEqual(0);
    expect(body.age_s).toBeLessThan(5);
  });

  it("accepts numbers sent as text (iPhone Shortcuts)", async () => {
    app = await buildApp();
    const post = await app.inject({
      method: "POST",
      url: "/api/persons/seu-jose/location",
      payload: { lat: "-8.0476", lng: "-34.877" },
    });
    expect(post.statusCode).toBe(200);
  });

  it("rejects an invalid location with 400", async () => {
    app = await buildApp();
    const post = await app.inject({
      method: "POST",
      url: "/api/persons/seu-jose/location",
      payload: { lat: 123, lng: 0 },
    });
    expect(post.statusCode).toBe(400);
  });

  it("answers 404 when there is no location yet", async () => {
    app = await buildApp();
    const get = await app.inject({ method: "GET", url: "/api/persons/ninguem/location" });
    expect(get.statusCode).toBe(404);
  });

  it("requires the token when one is configured", async () => {
    app = await buildApp({ locationToken: "demo-secret-123" });

    const without = await app.inject({
      method: "POST",
      url: "/api/persons/seu-jose/location",
      payload: place,
    });
    expect(without.statusCode).toBe(401);

    const wrong = await app.inject({
      method: "POST",
      url: "/api/persons/seu-jose/location",
      headers: { authorization: "Bearer wrong-secret-000" },
      payload: place,
    });
    expect(wrong.statusCode).toBe(401);

    const ok = await app.inject({
      method: "POST",
      url: "/api/persons/seu-jose/location",
      headers: { authorization: "Bearer demo-secret-123" },
      payload: place,
    });
    expect(ok.statusCode).toBe(200);
  });

  it("DELETE forgets the last location (204), also when there is none", async () => {
    app = await buildApp();
    await app.inject({ method: "POST", url: "/api/persons/seu-jose/location", payload: place });
    const del = await app.inject({ method: "DELETE", url: "/api/persons/seu-jose/location" });
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe("");
    const get = await app.inject({ method: "GET", url: "/api/persons/seu-jose/location" });
    expect(get.statusCode).toBe(404);
    const again = await app.inject({ method: "DELETE", url: "/api/persons/seu-jose/location" });
    expect(again.statusCode).toBe(204);
  });

  it("DELETE requires the token when one is configured", async () => {
    app = await buildApp({ locationToken: "demo-secret-123" });
    const auth = { authorization: "Bearer demo-secret-123" };
    await app.inject({ method: "POST", url: "/api/persons/seu-jose/location", headers: auth, payload: place });
    const without = await app.inject({ method: "DELETE", url: "/api/persons/seu-jose/location" });
    expect(without.statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/persons/seu-jose/location", headers: auth })).statusCode).toBe(200);
    const ok = await app.inject({ method: "DELETE", url: "/api/persons/seu-jose/location", headers: auth });
    expect(ok.statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/api/persons/seu-jose/location", headers: auth })).statusCode).toBe(404);
  });

  it("pushes the location to the dashboard", async () => {
    app = await buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");

    const dashboard = new WebSocket(`ws://127.0.0.1:${address.port}/ws/dashboard`);
    await new Promise<void>((resolve, reject) => {
      dashboard.once("open", () => resolve());
      dashboard.once("error", reject);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    const received = new Promise<{ source: string; event: { type: string; lat: number } }>(
      (resolve) => dashboard.once("message", (data) => resolve(JSON.parse(data.toString()))),
    );
    await app.inject({
      method: "POST",
      url: "/api/persons/seu-jose/location",
      payload: place,
    });

    const message = await received;
    expect(message.source).toBe("phone");
    expect(message.event.type).toBe("location");
    expect(message.event.lat).toBeCloseTo(-8.0476);
    dashboard.close();
  });
});
