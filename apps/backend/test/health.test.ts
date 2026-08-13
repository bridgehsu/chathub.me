import { describe, it, expect, beforeAll } from "vitest";
import type { FastifyInstance } from "fastify";

// 测试环境最小 env（不含真实密钥）
process.env.HX_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.HX_JWT_SECRET = "test-secret-test-secret-1234567890";
process.env.DATABASE_URL = "file:./test.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;

beforeAll(async () => {
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
});

describe("backend skeleton", () => {
  it("GET /health -> 200 healthy", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, status: "healthy" });
  });
  it("GET /version -> name/version", async () => {
    const res = await app.inject({ method: "GET", url: "/version" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, name: "hx-backend", stage: "MVP4" });
  });
  it("unknown route -> 404 with reqId", async () => {
    const res = await app.inject({ method: "GET", url: "/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json().ok).toBe(false);
  });
  it("GET /docs/json -> OpenAPI spec", async () => {
    const res = await app.inject({ method: "GET", url: "/docs/json" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.openapi).toBe("3.0.3");
    expect(body.paths["/auth/login"]).toBeDefined();
    expect(body.paths["/health"]).toBeDefined();
  });
  it("config fails fast without master key", async () => {
    const { loadConfig } = await import("../src/common/config.js");
    expect(() => loadConfig({ HX_LOOKUP_KEY: "x", HX_JWT_SECRET: "x".repeat(16), DATABASE_URL: "file:./x.db" } as NodeJS.ProcessEnv)).toThrow();
  });

  it("OPTIONS preflight returns 204 with CORS headers", async () => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/auth/login",
      headers: {
        origin: "http://192.168.1.200",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type"
      }
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("http://192.168.1.200");
    expect(String(res.headers["access-control-allow-methods"] || "")).toMatch(/POST/);
    expect(String(res.headers["access-control-allow-headers"] || "").toLowerCase()).toMatch(/authorization/);
  });

  it("GET reflects CORS origin header", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://localhost:5173" }
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });
});
