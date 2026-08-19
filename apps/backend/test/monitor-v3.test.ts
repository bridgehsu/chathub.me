import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

process.env.HX_MASTER_KEY = Buffer.alloc(32, 51).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 53).toString("base64");
process.env.HX_JWT_SECRET = "monitor-v3-test-secret-monitor-v3-test-1";
process.env.DATABASE_URL = "file:./test-monitor-v3.db";
process.env.NODE_ENV = "test";

let app!: FastifyInstance;
let prisma!: import("@prisma/client").PrismaClient;
let tenantId: string;
let deviceId: string;
let deviceToken: string;
let windowsDeviceId: string;
const tok: Record<string, string> = {};
const PW = "Secret123!pass";
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const agentAuth = (t: string) => ({ "x-monitor-device-token": t });

async function mkUser(username: string, role: string) {
  const { hashPassword } = await import("../src/auth/password.js");
  await prisma.user.create({
    data: { tenantId, username, role, status: "active", passwordHash: await hashPassword(PW) }
  });
}

const login = async (username: string) =>
  (await app.inject({ method: "POST", url: "/auth/login", payload: { username, password: PW } })).json().data
    ?.access as string;

beforeAll(async () => {
  resetSqliteDatabase("test-monitor-v3.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { seedPermissions } = await import("../src/rbac/permissions.js");
  tenantId = (await prisma.tenant.create({ data: { name: "MonitorV3Tenant" } })).id;
  await seedPermissions(prisma);
  await mkUser("admin", "Admin");
  await mkUser("manager", "Manager");
  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();
  for (const name of ["admin", "manager"]) tok[name] = await login(name);

  const registered = await app.inject({
    method: "POST",
    url: "/monitor/agent/register",
    payload: { tenant_id: tenantId, machine_id: "MACHINE-MAC", name: "Mac 机", os: "macos", version: "1.0.0" }
  });
  deviceId = registered.json().data.id as string;
  deviceToken = registered.json().data.agent_token as string;

  const windows = await app.inject({
    method: "POST",
    url: "/monitor/agent/register",
    payload: {
      tenant_id: tenantId,
      machine_id: "MACHINE-WIN",
      name: "Win 机",
      os: "windows",
      version: "1.0.0"
    }
  });
  windowsDeviceId = windows.json().data.id as string;
});

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("monitor v3 platform loop", () => {
  it("removes network policy APIs", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/monitor/network-policies",
      headers: auth(tok.admin)
    });
    expect(res.statusCode).toBe(404);
  });

  it("rejects arbitrary shell commands", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: { device_id: deviceId, command: "kill 1" }
    });
    expect(res.statusCode).toBe(400);
  });

  it("saves tenant clear paths and issues delete_paths only", async () => {
    const empty = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: { device_id: deviceId, type: "delete_paths" }
    });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error).toBe("clear_paths_empty");

    const saved = await app.inject({
      method: "PUT",
      url: "/monitor/clear-paths",
      headers: auth(tok.admin),
      payload: { macos_paths: ["/Users/Shared/CompanyData"], windows_paths: ["C:\\CompanyData"] }
    });
    expect(saved.statusCode).toBe(200);

    const created = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: { device_id: deviceId, type: "delete_paths" }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.type).toBe("delete_paths");
    expect(created.json().data.paths).toEqual(["/Users/Shared/CompanyData"]);

    const pending = await app.inject({
      method: "GET",
      url: `/monitor/agent/commands/pending?device_id=${deviceId}`
    });
    expect(pending.statusCode).toBe(200);
    expect(pending.json().data).toEqual([
      {
        id: created.json().data.id,
        type: "delete_paths",
        paths: ["/Users/Shared/CompanyData"]
      }
    ]);
  });

  it("fails leftover shell commands instead of handing them to the agent", async () => {
    await prisma.monitorCommand.create({
      data: { tenantId, deviceId: windowsDeviceId, command: "kill 1234", status: "pending" }
    });
    const pending = await app.inject({
      method: "GET",
      url: `/monitor/agent/commands/pending?device_id=${windowsDeviceId}`
    });
    expect(pending.json().data).toEqual([]);
    const leftover = await prisma.monitorCommand.findFirst({
      where: { deviceId: windowsDeviceId, command: "kill 1234" }
    });
    expect(leftover?.status).toBe("failed");
  });

  it("lets the agent pull and report AppLocker application-control policy", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/monitor/app-control-policies",
      headers: auth(tok.admin),
      payload: {
        name: "拦截安装器",
        enabled: true,
        rules: [
          {
            id: "block-acme",
            action: "block",
            rule_type: "exe",
            publisher: "O=Acme Corp, L=Shanghai, S=Shanghai, C=CN"
          }
        ]
      }
    });
    expect(created.statusCode).toBe(201);

    const denied = await app.inject({
      method: "POST",
      url: "/monitor/app-control-policies",
      headers: auth(tok.manager),
      payload: {
        name: "主管不可写",
        enabled: true,
        rules: [{ id: "x", action: "block", rule_type: "exe", path: "C:\\tool.exe" }]
      }
    });
    expect(denied.statusCode).toBe(403);

    const pulled = await app.inject({
      method: "GET",
      url: `/monitor/agent/application-control?device_id=${windowsDeviceId}`,
      headers: agentAuth(deviceToken)
    });
    expect(pulled.statusCode).toBe(401);

    const windowsToken = (
      await app.inject({
        method: "POST",
        url: "/monitor/agent/register",
        payload: {
          tenant_id: tenantId,
          machine_id: "MACHINE-WIN",
          name: "Win 机",
          os: "windows",
          version: "1.0.1"
        }
      })
    ).json().data.agent_token as string;

    const okPull = await app.inject({
      method: "GET",
      url: `/monitor/agent/application-control?device_id=${windowsDeviceId}`,
      headers: agentAuth(windowsToken)
    });
    expect(okPull.statusCode).toBe(200);
    expect(okPull.json().data.rules).toHaveLength(1);
    expect(okPull.json().data.rules[0].action).toBe("block");

    const status = await app.inject({
      method: "POST",
      url: "/monitor/agent/application-control/status",
      headers: agentAuth(windowsToken),
      payload: {
        device_id: windowsDeviceId,
        version: okPull.json().data.version,
        status: "success",
        rule_count: 1,
        engine: "ntfs"
      }
    });
    expect(status.statusCode).toBe(200);

    const devices = await app.inject({
      method: "GET",
      url: "/monitor/devices",
      headers: auth(tok.admin)
    });
    const win = (
      devices.json().data as Array<{
        id: string;
        app_control_rule_count: number | null;
        app_control_engine: string | null;
      }>
    ).find((row) => row.id === windowsDeviceId);
    expect(win?.app_control_rule_count).toBe(1);
    expect(win?.app_control_engine).toBe("ntfs");
  });
});
