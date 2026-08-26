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
let windowsDeviceToken: string;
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
  windowsDeviceToken = windows.json().data.agent_token as string;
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

  it("issues wipe_all for device clear on windows", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: { device_id: windowsDeviceId, type: "wipe_all" }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.type).toBe("wipe_all");
    expect(created.json().data.paths).toEqual([]);

    const pending = await app.inject({
      method: "GET",
      url: `/monitor/agent/commands/pending?device_id=${windowsDeviceId}`
    });
    expect(pending.statusCode).toBe(200);
    expect(pending.json().data).toEqual([
      {
        id: created.json().data.id,
        type: "wipe_all",
        paths: []
      }
    ]);
  });

  it("rejects duplicate wipe_all while clear is in progress", async () => {
    const win2 = await app.inject({
      method: "POST",
      url: "/monitor/agent/register",
      payload: {
        tenant_id: tenantId,
        machine_id: "MACHINE-WIN-CLEAR-DUP",
        name: "Win 清除去重",
        os: "windows",
        version: "1.0.0"
      }
    });
    const dupDeviceId = win2.json().data.id as string;

    const first = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: { device_id: dupDeviceId, type: "wipe_all" }
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: { device_id: dupDeviceId, type: "wipe_all" }
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe("clear_in_progress");

    const list = await app.inject({
      method: "GET",
      url: "/monitor/devices?page=1&page_size=50",
      headers: auth(tok.admin)
    });
    expect(list.statusCode).toBe(200);
    const row = (list.json().data as Array<{ id: string; clear_in_progress?: boolean }>).find(
      (d) => d.id === dupDeviceId
    );
    expect(row?.clear_in_progress).toBe(true);
  });

  it("rejects wipe_all on non-windows devices", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: { device_id: deviceId, type: "wipe_all" }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("unsupported_os");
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
    windowsDeviceToken = windowsToken;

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

  it("marks a device offline when last_seen_at is older than the heartbeat grace window", async () => {
    const { MONITOR_DEVICE_OFFLINE_AFTER_MS } = await import(
      "../src/monitor/service/device.service.js"
    );
    await prisma.monitorDevice.update({
      where: { id: deviceId },
      data: {
        status: "online",
        lastSeenAt: new Date(Date.now() - MONITOR_DEVICE_OFFLINE_AFTER_MS - 1_000)
      }
    });

    const listed = await app.inject({
      method: "GET",
      url: "/monitor/devices",
      headers: auth(tok.admin)
    });
    expect(listed.statusCode).toBe(200);
    const mac = (
      listed.json().data as Array<{ id: string; status: string }>
    ).find((row) => row.id === deviceId);
    expect(mac?.status).toBe("offline");

    const onlineOnly = await app.inject({
      method: "GET",
      url: "/monitor/devices?status=online",
      headers: auth(tok.admin)
    });
    expect(
      (onlineOnly.json().data as Array<{ id: string }>).some((row) => row.id === deviceId)
    ).toBe(false);

    const stored = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    expect(stored?.status).toBe("offline");
  });

  it("stores desktop session on heartbeat and keeps last user after logout", async () => {
    type DeviceDesktopRow = {
      id: string;
      desktop_session_state: string | null;
      last_desktop_username: string | null;
      last_desktop_nickname: string | null;
      desktop_logged_out_at: string | null;
    };

    const loggedIn = await app.inject({
      method: "POST",
      url: "/monitor/agent/heartbeat",
      headers: agentAuth(windowsDeviceToken),
      payload: {
        device_id: windowsDeviceId,
        desktop_session: {
          state: "logged_in",
          last_user: {
            user_id: "user-agent-1",
            username: "agent01",
            nickname: "小王",
            role: "Agent",
            tenant_id: tenantId
          },
          session_updated_at: "2026-08-26T10:00:00.000Z"
        }
      }
    });
    expect(loggedIn.statusCode).toBe(200);

    let listed = await app.inject({
      method: "GET",
      url: "/monitor/devices",
      headers: auth(tok.admin)
    });
    let win = (listed.json().data as DeviceDesktopRow[]).find((row) => row.id === windowsDeviceId);
    expect(win?.desktop_session_state).toBe("logged_in");
    expect(win?.last_desktop_username).toBe("agent01");
    expect(win?.last_desktop_nickname).toBe("小王");

    const loggedOut = await app.inject({
      method: "POST",
      url: "/monitor/agent/heartbeat",
      headers: agentAuth(windowsDeviceToken),
      payload: {
        device_id: windowsDeviceId,
        desktop_session: {
          state: "logged_out",
          last_user: {
            user_id: "user-agent-1",
            username: "agent01",
            nickname: "小王",
            role: "Agent",
            tenant_id: tenantId
          },
          session_updated_at: "2026-08-26T11:00:00.000Z",
          logged_out_at: "2026-08-26T11:00:00.000Z"
        }
      }
    });
    expect(loggedOut.statusCode).toBe(200);

    listed = await app.inject({
      method: "GET",
      url: "/monitor/devices",
      headers: auth(tok.admin)
    });
    win = (listed.json().data as DeviceDesktopRow[]).find((row) => row.id === windowsDeviceId);
    expect(win?.desktop_session_state).toBe("logged_out");
    expect(win?.last_desktop_username).toBe("agent01");
    expect(win?.desktop_logged_out_at).toBeTruthy();
  });

  it("ingests file inventory, registers exe as software, and scans on demand", async () => {
    const windowsToken = (
      await app.inject({
        method: "POST",
        url: "/monitor/agent/register",
        payload: {
          tenant_id: tenantId,
          machine_id: "MACHINE-WIN",
          name: "Win 机",
          os: "windows",
          version: "1.0.2"
        }
      })
    ).json().data.agent_token as string;

    const ingest = await app.inject({
      method: "POST",
      url: "/monitor/agent/file-inventory",
      headers: agentAuth(windowsToken),
      payload: {
        device_id: windowsDeviceId,
        items: [
          {
            path: "C:\\Users\\demo\\Downloads\\tool.exe",
            name: "tool.exe",
            kind: "file",
            size: 1024,
            modified_at: "1710000000"
          },
          {
            path: "C:\\Users\\demo\\Downloads",
            name: "Downloads",
            kind: "dir",
            size: 0
          }
        ]
      }
    });
    expect(ingest.statusCode).toBe(200);

    const files = await app.inject({
      method: "GET",
      url: `/monitor/devices/${windowsDeviceId}/files`,
      headers: auth(tok.admin)
    });
    expect(files.statusCode).toBe(200);
    expect(files.json().data).toHaveLength(2);
    const exeId = (
      files.json().data as Array<{ id: string; name: string }>
    ).find((row) => row.name === "tool.exe")!.id;

    const registered = await app.inject({
      method: "POST",
      url: `/monitor/devices/${windowsDeviceId}/software/register`,
      headers: auth(tok.admin),
      payload: { file_ids: [exeId] }
    });
    expect(registered.statusCode).toBe(200);
    expect(registered.json().data.created).toBe(1);

    const software = await app.inject({
      method: "GET",
      url: `/monitor/devices/${windowsDeviceId}/software`,
      headers: auth(tok.admin)
    });
    expect(software.json().data[0].install_path).toBe("C:\\Users\\demo\\Downloads\\tool.exe");

    const scanSoft = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: { device_id: windowsDeviceId, type: "scan_software" }
    });
    expect(scanSoft.statusCode).toBe(201);
    expect(scanSoft.json().data.type).toBe("scan_software");

    const clearSelected = await app.inject({
      method: "POST",
      url: "/monitor/commands",
      headers: auth(tok.admin),
      payload: {
        device_id: windowsDeviceId,
        type: "delete_paths",
        paths: ["C:\\Users\\demo\\Downloads\\tool.exe"]
      }
    });
    expect(clearSelected.statusCode).toBe(201);

    const whitelist = await app.inject({
      method: "PUT",
      url: "/monitor/whitelist/global",
      headers: auth(tok.admin),
      payload: {
        enabled: true,
        paths: ["C:\\Users\\demo\\Downloads\\tool.exe"],
        push: false
      }
    });
    expect(whitelist.statusCode).toBe(200);

    const pulled = await app.inject({
      method: "GET",
      url: `/monitor/agent/application-control?device_id=${windowsDeviceId}`,
      headers: agentAuth(windowsToken)
    });
    expect(pulled.statusCode).toBe(200);
    expect(pulled.json().data.mode).toBe("whitelist");
  });

  it("merges global whitelist paths with device software whitelist", async () => {
    const windowsToken = (
      await app.inject({
        method: "POST",
        url: "/monitor/agent/register",
        payload: {
          tenant_id: tenantId,
          machine_id: "MACHINE-WIN",
          name: "Win 机",
          os: "windows",
          version: "1.0.3"
        }
      })
    ).json().data.agent_token as string;

    const saved = await app.inject({
      method: "PUT",
      url: "/monitor/whitelist/global",
      headers: auth(tok.admin),
      payload: {
        enabled: true,
        paths: ["C:\\Program Files\\Company"],
        push: true
      }
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.pushed).toBeGreaterThan(0);

    await prisma.monitorSoftware.create({
      data: {
        deviceId: windowsDeviceId,
        name: "LocalTool",
        installPath: "C:\\Users\\demo\\LocalTool\\tool.exe",
        processIds: "[]"
      }
    });
    const software = await prisma.monitorSoftware.findFirst({
      where: { deviceId: windowsDeviceId, installPath: "C:\\Users\\demo\\LocalTool\\tool.exe" }
    });

    const added = await app.inject({
      method: "POST",
      url: `/monitor/devices/${windowsDeviceId}/whitelist`,
      headers: auth(tok.admin),
      payload: { software_ids: [software!.id], push: true }
    });
    expect(added.statusCode).toBe(200);

    const pulled = await app.inject({
      method: "GET",
      url: `/monitor/agent/application-control?device_id=${windowsDeviceId}`,
      headers: agentAuth(windowsToken)
    });
    expect(pulled.statusCode).toBe(200);
    expect(pulled.json().data.mode).toBe("whitelist");
    const paths = (pulled.json().data.rules as Array<{ path?: string }>).map((rule) => rule.path);
    expect(paths).toContain("C:\\Program Files\\Company");
    expect(paths).toContain("C:\\Users\\demo\\LocalTool\\tool.exe");
  });
});
