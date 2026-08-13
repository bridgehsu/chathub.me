import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 11).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 13).toString("base64");
process.env.HX_JWT_SECRET = "releases-test-secret-releases-test-123456";
process.env.DATABASE_URL = "file:./test-releases.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;

beforeAll(async () => {
  resetSqliteDatabase("test-releases.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();

  await prisma.appRelease.create({
    data: {
      tenantId: null,
      platform: "mac_arm64",
      version: "2.0.0",
      channel: "stable",
      downloadUrl: "https://example.com/hx-2.0.0.dmg",
      sha256: "a".repeat(64),
      mandatory: false,
      minSupportedVer: "1.5.0",
      status: "published"
    }
  });
});

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("updates check", () => {
  it("returns must_update when current version is below min_supported_version", async () => {
    const r = await app.inject({
      method: "GET",
      url: "/updates/check?platform=mac_arm64&current_version=1.0.0&channel=stable"
    });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.ok).toBe(true);
    expect(body.data.must_update).toBe(true);
    expect(body.data.latest_version).toBe("2.0.0");
    expect(body.data.download_url).toContain("example.com");
  });

  it("allows usage when current version meets min_supported_version", async () => {
    const r = await app.inject({
      method: "GET",
      url: "/updates/check?platform=mac_arm64&current_version=1.6.0&channel=stable"
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.must_update).toBe(false);
  });
});
