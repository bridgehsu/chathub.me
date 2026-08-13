import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetSqliteDatabase } from "./helpers/sqlite-migrate.js";

const objectStore = new Map<string, Buffer>();

vi.mock("../src/media/minio.js", () => ({
  buildObjectKey: (tenantId: string, type: string, filename: string) => `${tenantId}/${type}/${filename}`,
  publicUrl: (key: string) => `http://minio.test/${key}`,
  uploadObject: async (key: string, input: Buffer | Readable) => {
    const buf = Buffer.isBuffer(input) ? input : Buffer.from("stream");
    objectStore.set(key, buf);
  },
  getObjectStream: async (key: string) => {
    const buf = objectStore.get(key);
    if (!buf) throw new Error("missing_object");
    return Readable.from(buf);
  }
}));

process.env.HX_MASTER_KEY = Buffer.alloc(32, 11).toString("base64");
process.env.HX_LOOKUP_KEY = Buffer.alloc(32, 13).toString("base64");
process.env.HX_JWT_SECRET = "session-env-test-secret-session-env-123456";
process.env.DATABASE_URL = "file:./test-session-env.db";
process.env.NODE_ENV = "test";

const PW = "TestPass123!";

let app: FastifyInstance;
let prisma: import("@prisma/client").PrismaClient;
let token: string;
let userId: string;

beforeAll(async () => {
  resetSqliteDatabase("test-session-env.db");
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient();
  const { hashPassword } = await import("../src/auth/password.js");
  const tenant = await prisma.tenant.create({ data: { name: "t-session-env", status: "active" } });
  const user = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      username: "agent",
      nickname: "Agent",
      passwordHash: await hashPassword(PW),
      role: "Agent",
      status: "active"
    }
  });
  userId = user.id;

  const { buildServer } = await import("../src/server.js");
  const { loadConfig } = await import("../src/common/config.js");
  app = await buildServer(loadConfig());
  await app.ready();

  token = (
    await app.inject({ method: "POST", url: "/auth/login", payload: { username: "agent", password: PW } })
  ).json().data.access as string;
});

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

const auth = () => ({ authorization: `Bearer ${token}` });

describe("session-env groups & environments", () => {
  it("bootstrap creates default group", async () => {
    const r = await app.inject({ method: "GET", url: "/session-env/bootstrap", headers: auth() });
    expect(r.statusCode).toBe(200);
    const data = r.json().data;
    expect(data.groups.length).toBeGreaterThanOrEqual(1);
    expect(data.groups.some((g: { is_default: boolean }) => g.is_default)).toBe(true);
    expect(Array.isArray(data.environments)).toBe(true);
  });

  it("create / rename group and create / rename / move environment", async () => {
    const boot = await app.inject({ method: "GET", url: "/session-env/bootstrap", headers: auth() });
    const defaultId = boot.json().data.groups.find((g: { is_default: boolean }) => g.is_default).id as string;

    const cg = await app.inject({
      method: "POST",
      url: "/session-env/groups",
      headers: auth(),
      payload: { name: "VIP 客户" }
    });
    expect(cg.statusCode).toBe(201);
    const vipId = cg.json().data.id as string;

    const cgAgain = await app.inject({
      method: "POST",
      url: "/session-env/groups",
      headers: auth(),
      payload: { name: "VIP 客户" }
    });
    expect(cgAgain.statusCode).toBe(201);
    expect(cgAgain.json().data.id).toBe(vipId);

    const rg = await app.inject({
      method: "PATCH",
      url: `/session-env/groups/${vipId}`,
      headers: auth(),
      payload: { name: "重点客户" }
    });
    expect(rg.statusCode).toBe(200);
    expect(rg.json().data.name).toBe("重点客户");

    const ce = await app.inject({
      method: "POST",
      url: "/session-env/environments",
      headers: auth(),
      payload: {
        id: "env-local-test-001", name: "环境A · WA", group_id: defaultId,
        fingerprint: {
          enabled: true, browser: "Chrome Smart Match", os: "Windows", user_agent: "",
          cpu_cores: 4, memory: 8, webgl_metadata: "system_default", webgl_vendor: "", webgl_renderer: "",
          webgpu: "system_default", webgl_image: "system_default",
          speech_voices: "system_default", bluetooth: "system_default", battery: "system_default", do_not_track: "enabled", client_rects: "system_default",
          webrtc: "system_default", port_scan_protection: "system_default", allowed_port_range: "blocked_all",
          snapshot: { instance_id: "fp-test-env-local-001", generated_at: "2026-01-01T00:00:00.000Z", status: "pending" }
        }
      }
    });
    expect(ce.statusCode).toBe(201);
    expect(ce.json().data.id).toBe("env-local-test-001");
    expect(ce.json().data.group_id).toBe(defaultId);
    expect(ce.json().data.fingerprint.os).toBe("Windows");

    const re = await app.inject({
      method: "PATCH",
      url: "/session-env/environments/env-local-test-001",
      headers: auth(),
      payload: { name: "环境A · 改名" }
    });
    expect(re.statusCode).toBe(200);
    expect(re.json().data.name).toBe("环境A · 改名");

    const mv = await app.inject({
      method: "PATCH",
      url: "/session-env/environments/env-local-test-001",
      headers: auth(),
      payload: { group_id: vipId }
    });
    expect(mv.statusCode).toBe(200);
    expect(mv.json().data.group_id).toBe(vipId);

    const row = await prisma.accountEnv.findUnique({ where: { id: "env-local-test-001" } });
    expect(row?.ownerUserId).toBe(userId);
    expect(row?.groupId).toBe(vipId);
    expect(row?.metadataEncrypted).toBeTruthy();
  });

  it("PATCH fingerprint updates DTO and writes audit row", async () => {
    const boot = await app.inject({ method: "GET", url: "/session-env/bootstrap", headers: auth() });
    const defaultId = boot.json().data.groups.find((g: { is_default: boolean }) => g.is_default).id as string;

    const created = await app.inject({
      method: "POST",
      url: "/session-env/environments",
      headers: auth(),
      payload: {
        id: "env-fp-audit-001",
        name: "指纹审计环境",
        group_id: defaultId,
        fingerprint: {
          enabled: true,
          browser: "Chrome Smart Match",
          os: "macOS",
          user_agent: "UA-BEFORE",
          cpu_cores: 4,
          memory: 8,
          webgl_metadata: "system_default",
          webgl_vendor: "",
          webgl_renderer: "",
          webgpu: "system_default",
          webgl_image: "system_default",
          speech_voices: "system_default",
          bluetooth: "system_default",
          battery: "system_default",
          do_not_track: "enabled",
          client_rects: "system_default",
          webrtc: "system_default",
          port_scan_protection: "system_default",
          allowed_port_range: "blocked_all",
          snapshot: { instance_id: "fp-test-audit-001", generated_at: "2026-01-01T00:00:00.000Z", status: "pending" }
        }
      }
    });
    expect(created.statusCode).toBe(201);

    const patched = await app.inject({
      method: "PATCH",
      url: "/session-env/environments/env-fp-audit-001",
      headers: auth(),
      payload: {
        fingerprint: {
          enabled: true,
          browser: "Chrome Smart Match",
          os: "Windows",
          user_agent: "UA-AFTER-LONG-STRING",
          cpu_cores: 4,
          memory: 8,
          webgl_metadata: "system_default",
          webgl_vendor: "",
          webgl_renderer: "",
          webgpu: "system_default",
          webgl_image: "system_default",
          speech_voices: "system_default",
          bluetooth: "system_default",
          battery: "system_default",
          do_not_track: "enabled",
          client_rects: "system_default",
          webrtc: "disabled",
          port_scan_protection: "restrict_local_probing",
          allowed_port_range: "blocked_all",
          snapshot: { instance_id: "fp-test-audit-002", generated_at: "2026-01-01T00:00:00.000Z", status: "pending" }
        }
      }
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data.fingerprint.os).toBe("Windows");
    expect(patched.json().data.fingerprint.webrtc).toBe("disabled");
    expect(patched.json().data.fingerprint.user_agent).toBe("UA-AFTER-LONG-STRING");

    const audits = await prisma.auditLog.findMany({
      where: {
        actionType: { in: ["SESSION_ENV_FINGERPRINT_CREATED", "SESSION_ENV_FINGERPRINT_UPDATED"] },
        userId
      },
      orderBy: { createdAt: "asc" }
    });
    expect(audits.length).toBeGreaterThanOrEqual(2);
    expect(audits.some((a) => a.actionType === "SESSION_ENV_FINGERPRINT_CREATED")).toBe(true);
    expect(audits.some((a) => a.actionType === "SESSION_ENV_FINGERPRINT_UPDATED")).toBe(true);
  });

  it("cannot delete default group", async () => {
    const boot = await app.inject({ method: "GET", url: "/session-env/bootstrap", headers: auth() });
    const defaultId = boot.json().data.groups.find((g: { is_default: boolean }) => g.is_default).id as string;
    const r = await app.inject({
      method: "DELETE",
      url: `/session-env/groups/${defaultId}`,
      headers: auth()
    });
    expect(r.statusCode).toBe(400);
  });

  it("delete environment via POST /delete is idempotent", async () => {
    const boot = await app.inject({ method: "GET", url: "/session-env/bootstrap", headers: auth() });
    const defaultId = boot.json().data.groups.find((g: { is_default: boolean }) => g.is_default).id as string;
    const envId = "env-local-delete-me-001";

    const created = await app.inject({
      method: "POST",
      url: "/session-env/environments",
      headers: auth(),
      payload: { id: envId, name: "待删会话", group_id: defaultId, platform: "whatsapp" }
    });
    expect(created.statusCode).toBe(201);

    const del1 = await app.inject({
      method: "POST",
      url: `/session-env/environments/${envId}/delete`,
      headers: auth()
    });
    expect(del1.statusCode).toBe(200);
    expect(del1.json().data.deleted).toBe(true);

    const boot2 = await app.inject({ method: "GET", url: "/session-env/bootstrap", headers: auth() });
    expect(boot2.json().data.environments.some((e: { id: string }) => e.id === envId)).toBe(false);

    const del2 = await app.inject({
      method: "POST",
      url: `/session-env/environments/${envId}/delete`,
      headers: auth()
    });
    expect(del2.statusCode).toBe(200);
    expect(del2.json().data.deleted).toBe(true);
  });

  it("accepts create with protocol enabled:false and no code (normal new session)", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/session-env/environments",
      headers: auth(),
      payload: {
        id: "env-plain-no-protocol-001",
        name: "普通新会话",
        platform: "whatsapp",
        protocol: { enabled: false },
        partition_random_key: "11223344556677889900aabbccddeeff"
      }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.partition_random_key).toBe("11223344556677889900aabbccddeeff");
  });

  it("accepts create with empty protocol_code (desktop default off)", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/session-env/environments",
      headers: auth(),
      payload: {
        id: "env-empty-protocol-001",
        name: "空协议号环境",
        platform: "telegram",
        protocol: { enabled: false, protocol_code: "" },
        partition_random_key: "abcdef0123456789abcdef0123456789"
      }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.id).toBe("env-empty-protocol-001");
    expect(created.json().data.partition_random_key).toBe("abcdef0123456789abcdef0123456789");
  });

  it("clones a source environment by its 32-character protocol code", async () => {
    const code = "0123456789abcdef0123456789abcdef";
    const fingerprint = {
      enabled: true, browser: "Chrome Smart Match", os: "Windows", user_agent: "source-ua",
      cpu_cores: 4, memory: 8, webgl_metadata: "system_default", webgl_vendor: "source-vendor", webgl_renderer: "source-renderer",
      webgpu: "system_default", webgl_image: "system_default", speech_voices: "system_default", bluetooth: "system_default",
      battery: "system_default", do_not_track: "enabled", client_rects: "system_default", webrtc: "system_default",
      port_scan_protection: "system_default", allowed_port_range: "blocked_all",
      snapshot: { instance_id: "fp-protocol-source-001", generated_at: "2026-01-01T00:00:00.000Z", status: "pending" }
    };
    const source = await app.inject({
      method: "POST", url: "/session-env/environments", headers: auth(),
      payload: {
        id: "env-protocol-source-001", name: "协议源环境", fingerprint,
        proxy: { enabled: true, type: "https", host: "proxy.example", port: "443", username: "u", password: "p" },
        protocol: { enabled: false, protocol_code: code }
      }
    });
    expect(source.statusCode).toBe(201);
    expect(source.json().data.protocol.protocol_code).toBe(code);

    const clone = await app.inject({
      method: "POST", url: "/session-env/environments", headers: auth(),
      payload: { id: "env-protocol-clone-001", name: "协议复制环境", protocol: { enabled: true, protocol_code: code } }
    });
    expect(clone.statusCode).toBe(201);
    expect(clone.json().data.protocol.source_env_id).toBe("env-protocol-source-001");
    expect(clone.json().data.fingerprint.user_agent).toBe("source-ua");
    expect(clone.json().data.proxy.host).toBe("proxy.example");
    const row = await prisma.accountEnv.findUnique({ where: { id: "env-protocol-clone-001" } });
    expect(row?.protocolCodeHash).toBeNull();
  });

  it("keeps protocol registry after source delete so snapshot and clone still work", async () => {
    const code = "fedcba9876543210fedcba9876543210";
    const fingerprint = {
      enabled: true, browser: "Chrome Smart Match", os: "Windows", user_agent: "registry-ua",
      cpu_cores: 4, memory: 8, webgl_metadata: "system_default", webgl_vendor: "v", webgl_renderer: "r",
      webgpu: "system_default", webgl_image: "system_default", speech_voices: "system_default", bluetooth: "system_default",
      battery: "system_default", do_not_track: "enabled", client_rects: "system_default", webrtc: "system_default",
      port_scan_protection: "system_default", allowed_port_range: "blocked_all",
      snapshot: { instance_id: "fp-protocol-registry-001", generated_at: "2026-01-01T00:00:00.000Z", status: "pending" }
    };
    const source = await app.inject({
      method: "POST", url: "/session-env/environments", headers: auth(),
      payload: {
        id: "env-protocol-registry-source", name: "登记源", fingerprint,
        protocol: { enabled: false, protocol_code: code }
      }
    });
    expect(source.statusCode).toBe(201);

    const { hashProtocolCode } = await import("../src/session-env/protocol-registry.js");
    const hash = hashProtocolCode(code);
    const registry = await prisma.protocolEnvRegistry.findUnique({ where: { protocolCodeHash: hash } });
    expect(registry).toBeTruthy();
    const bytes = Buffer.from("fake-partition-tgz");
    const objectKey = `partition-snapshots/${registry!.tenantId}/${createHash("sha256").update(code).digest("hex")}.waenv.tgz`;
    objectStore.set(objectKey, bytes);
    await prisma.partitionSnapshotFile.create({
      data: { partitionRandomKey: code, fileUrl: `http://minio.test/${objectKey}` }
    });

    const del = await app.inject({
      method: "POST",
      url: "/session-env/environments/env-protocol-registry-source/delete",
      headers: auth()
    });
    expect(del.statusCode).toBe(200);
    const deleted = await prisma.accountEnv.findUnique({ where: { id: "env-protocol-registry-source" } });
    expect(deleted?.status).toBe("deleted");
    expect(deleted?.protocolCodeHash).toBeNull();
    expect(await prisma.protocolEnvRegistry.findUnique({ where: { protocolCodeHash: hash } })).toBeTruthy();

    const getSnap = await app.inject({
      method: "GET",
      url: `/session-env/partition-snapshots/${code}`,
      headers: auth()
    });
    expect(getSnap.statusCode).toBe(200);
    expect(getSnap.rawPayload).toEqual(bytes);

    const clone = await app.inject({
      method: "POST", url: "/session-env/environments", headers: auth(),
      payload: {
        id: "env-protocol-registry-clone",
        name: "删源后复制",
        protocol: { enabled: true, protocol_code: code }
      }
    });
    expect(clone.statusCode).toBe(201);
    expect(clone.json().data.fingerprint.user_agent).toBe("registry-ua");
    expect(clone.json().data.partition_random_key).toBe(code);

    // 新模型：无 registry 也可按 partition_random_key 建会话（指纹由环境包恢复）。
    const byKeyOnly = await app.inject({
      method: "POST", url: "/session-env/environments", headers: auth(),
      payload: {
        id: "env-protocol-missing",
        name: "无登记",
        protocol: { enabled: true, protocol_code: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
      }
    });
    expect(byKeyOnly.statusCode).toBe(201);
    expect(byKeyOnly.json().data.partition_random_key).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");

    const missingSnap = await app.inject({
      method: "GET",
      url: "/session-env/partition-snapshots/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      headers: auth()
    });
    expect(missingSnap.statusCode).toBe(404);
    expect(missingSnap.json().error).toBe("snapshot_not_found");
  });
});
