import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 51).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 53).toString("base64");
process.env.HX_JWT_SECRET = "crash-report-test-secret-123456789";
process.env.DATABASE_URL = "file:./test-client-crash-reports.db";
process.env.NODE_ENV = "test";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let token: string;
let tenantId: string;
let userId: string;

const report = {
  id: "01c2e7d9-5cd3-4f71-a72b-ff0cadba3302",
  occurred_at: "2026-07-28T10:00:00.000Z",
  type: "renderer_crashed",
  process: "desktop_renderer",
  reason: "crashed",
  exit_code: 9,
  app_version: "0.0.6",
  platform: "darwin",
  electron_version: "33.0.2",
  stack: "    at safeFrame (app.js:10:2)"
};

beforeAll(async () => {
  resetSqliteDatabase("test-client-crash-reports.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const tenant = await prisma.tenant.create({ data: { name: "Crash tenant" } });
  tenantId = tenant.id;
  const { hashPassword } = await import("../src/auth/password.js");
  const user = await prisma.user.create({ data: { tenantId, username: "crash-user", passwordHash: await hashPassword("Secret123!pass") } });
  userId = user.id;
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  token = (await app.inject({ method: "POST", url: "/auth/login", payload: { username: "crash-user", password: "Secret123!pass" } })).json().data.access;
});

afterAll(async () => { await app?.close(); await prisma?.$disconnect(); });

describe("client crash reports", () => {
  it("stores authenticated metadata-only reports and accepts a retry idempotently", async () => {
    const headers = { authorization: `Bearer ${token}` };
    const first = await app.inject({ method: "POST", url: "/client-crash-reports", headers, payload: { reports: [report] } });
    expect(first.statusCode).toBe(201);
    expect(first.json().data.accepted_ids).toEqual([report.id]);
    const row = await prisma.clientCrashReport.findUnique({ where: { id: report.id } });
    expect(row).toMatchObject({ tenantId, userId, type: "renderer_crashed", process: "desktop_renderer", reason: "crashed" });
    expect(row?.stack).toBe(report.stack);

    const retry = await app.inject({ method: "POST", url: "/client-crash-reports", headers, payload: { reports: [report] } });
    expect(retry.statusCode).toBe(201);
    expect(await prisma.clientCrashReport.count({ where: { id: report.id } })).toBe(1);
  });

  it("requires auth and rejects non-whitelisted fields", async () => {
    const unauthenticated = await app.inject({ method: "POST", url: "/client-crash-reports", payload: { reports: [report] } });
    expect(unauthenticated.statusCode).toBe(401);
    const invalid = await app.inject({ method: "POST", url: "/client-crash-reports", headers: { authorization: `Bearer ${token}` }, payload: { reports: [{ ...report, id: "813f5f1a-648e-40e9-a58a-2bd17d52c2fd", message: "must-not-be-stored" }] } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).not.toContain("must-not-be-stored");
  });
});
