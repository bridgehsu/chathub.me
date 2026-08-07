import type { PrismaClient, SessionEnvGroup, AccountEnv } from "@prisma/client";
import { createHash } from "node:crypto";
import { decryptJson, encryptJson } from "../crypto/encryption.js";
import {
  findActiveSourceEnv,
  hashProtocolCode,
  readRegistryConfig,
  resolveRegistryForUser,
  upsertProtocolRegistry
} from "./protocol-registry.js";

const DEFAULT_GROUP_NAME = "默认分组";

export type GroupDto = {
  id: string;
  name: string;
  is_default: boolean;
  sort_order: number;
};

export type EnvironmentDto = {
  id: string;
  group_id: string | null;
  name: string;
  platform: string;
  status: string;
  owner_user_id: string | null;
  /** Electron partition 明文 32 位随机码（协议号）；对齐 partition_snapshot_files */
  partition_random_key: string | null;
  created_at: string;
  updated_at: string;
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  protocol?: ProtocolConfig;
};

export type FingerprintConfig = {
  enabled: boolean; browser: string; os: string; user_agent: string; cpu_cores: "system_default" | 2 | 4 | 8 | 12; memory: "system_default" | 4 | 8 | 16 | 32;
  webgl_metadata: string; webgl_vendor: string; webgl_renderer: string; webgpu: string; webgl_image: string; speech_voices: string; bluetooth: string;
  battery: string; do_not_track: string; client_rects: string; webrtc: string; port_scan_protection: string;
  allowed_port_range: string;
  snapshot: FingerprintSnapshot;
};

export type FingerprintSnapshot = {
  instance_id: string; generated_at: string; status: "pending" | "prepared" | "verified" | "mismatch" | "failed";
  captured_at?: string; error?: string; user_agent?: string; platform?: string; language?: string; languages?: string[]; timezone?: string;
  hardware_concurrency?: number | null; device_memory?: number | null; webgl_vendor?: string | null; webgl_renderer?: string | null;
  webgpu?: "present" | "absent" | "unknown"; do_not_track?: string | null; speech_voices_count?: number | null;
  battery?: { charging: boolean | null; level: number | null } | null; client_rect_sample?: { width: number; height: number } | null;
  screen?: { width: number; height: number; color_depth: number; device_pixel_ratio: number };
};


export type ProxyConfig = {
  enabled: boolean;
  type: "http" | "https" | "socks5";
  host: string;
  port: string;
  username: string;
  password: string;
};

export type ProtocolConfig = {
  enabled: boolean;
  /** 32 位会话环境复制码；不是协议账号或认证凭据。 */
  protocol_code?: string;
  /** 被复制的源环境；源环境为空时表示本环境是登录态源。 */
  source_env_id?: string;
};

function groupDto(g: SessionEnvGroup): GroupDto {
  return {
    id: g.id,
    name: g.name,
    is_default: g.isDefault,
    sort_order: g.sortOrder
  };
}

function envDto(e: AccountEnv): EnvironmentDto {
  let fingerprint: FingerprintConfig | undefined;
  let proxy: ProxyConfig | undefined;
  let protocol: ProtocolConfig | undefined;
  if (e.metadataEncrypted) {
    try {
      const metadata = decryptJson<{
        fingerprint?: FingerprintConfig;
        proxy?: ProxyConfig;
        protocol?: ProtocolConfig;
      }>(e.metadataEncrypted);
      fingerprint = metadata.fingerprint;
      proxy = metadata.proxy;
      protocol = metadata.protocol;
    } catch {
      // Old or invalid metadata must not make the environment list unavailable.
    }
  }
  return {
    id: e.id,
    group_id: e.groupId,
    name: e.name,
    platform: e.platform,
    status: e.status,
    owner_user_id: e.ownerUserId,
    partition_random_key: e.partitionRandomKey ?? null,
    created_at: e.createdAt.toISOString(),
    updated_at: e.updatedAt.toISOString(),
    ...(fingerprint ? { fingerprint } : {}),
    ...(proxy ? { proxy } : {}),
    ...(protocol ? { protocol } : {})
  };
}

function normalizePartitionRandomKey(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const key = String(value).trim().toLowerCase();
  if (!key) return null;
  if (!/^[a-f0-9]{32}$/.test(key)) return undefined;
  return key;
}

function protocolCodeHash(code: string): string {
  return hashProtocolCode(code);
}

async function resolveProtocolClone(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  protocol: ProtocolConfig | undefined
): Promise<
  | { ok: true; protocol: ProtocolConfig | undefined; fingerprint?: FingerprintConfig; proxy?: ProxyConfig; codeHash?: string }
  | { ok: false; error: "protocol_code_not_found" | "protocol_source_forbidden" }
> {
  if (!protocol) return { ok: true, protocol };
  const code = String(protocol.protocol_code || "").trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(code)) return { ok: false, error: "protocol_code_not_found" };
  // 源环境创建时只登记随机复制码；复制目标查独立 registry（源会话可已删除）。
  if (!protocol.enabled) {
    return { ok: true, protocol: { enabled: false, protocol_code: code }, codeHash: protocolCodeHash(code) };
  }

  const registry = await resolveRegistryForUser(prisma, tenantId, userId, code);
  if (!registry) {
    // 兼容：仅有旧 AccountEnv 索引、尚未回填 registry 时再查一次存活源。
    const source = await findActiveSourceEnv(prisma, tenantId, code);
    if (!source) return { ok: false, error: "protocol_code_not_found" };
    if (source.ownerUserId !== userId && source.assignedUserId !== userId) {
      return { ok: false, error: "protocol_source_forbidden" };
    }
    let metadata: { fingerprint?: FingerprintConfig; proxy?: ProxyConfig } = {};
    if (source.metadataEncrypted) {
      try {
        metadata = decryptJson<typeof metadata>(source.metadataEncrypted);
      } catch {
        /* source remains cloneable without optional config */
      }
    }
    return {
      ok: true,
      protocol: { enabled: true, protocol_code: code, source_env_id: source.id },
      fingerprint: metadata.fingerprint,
      proxy: metadata.proxy
    };
  }

  if (registry.ownerUserId !== userId) return { ok: false, error: "protocol_source_forbidden" };

  const fromRegistry = readRegistryConfig(registry);
  let fingerprint = fromRegistry.fingerprint;
  let proxy = fromRegistry.proxy;
  let sourceEnvId: string | undefined;

  if (!fingerprint || !proxy) {
    const source = await findActiveSourceEnv(prisma, tenantId, code);
    if (source?.metadataEncrypted) {
      try {
        const metadata = decryptJson<{ fingerprint?: FingerprintConfig; proxy?: ProxyConfig }>(
          source.metadataEncrypted
        );
        fingerprint = fingerprint ?? metadata.fingerprint;
        proxy = proxy ?? metadata.proxy;
        sourceEnvId = source.id;
      } catch {
        /* optional */
      }
    }
  } else {
    const source = await findActiveSourceEnv(prisma, tenantId, code);
    sourceEnvId = source?.id;
  }

  return {
    ok: true,
    protocol: { enabled: true, protocol_code: code, ...(sourceEnvId ? { source_env_id: sourceEnvId } : {}) },
    fingerprint,
    proxy
  };
}

type EnvMetadataPatch = {
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
  protocol?: ProtocolConfig;
};

/** 合并写入加密 metadata（保留未改字段）。 */
function metadataMerge(existing: string | null, patch: EnvMetadataPatch): string {
  let metadata: Record<string, unknown> = {};
  if (existing) {
    try {
      metadata = decryptJson<Record<string, unknown>>(existing);
    } catch {
      // Corrupt legacy metadata is replaced by a valid encrypted payload.
    }
  }
  return encryptJson({
    ...metadata,
    ...(patch.fingerprint !== undefined ? { fingerprint: patch.fingerprint } : {}),
    ...(patch.proxy !== undefined ? { proxy: patch.proxy } : {}),
    ...(patch.protocol !== undefined ? { protocol: patch.protocol } : {})
  });
}

/** 审计用指纹摘要：不含完整 UA 明文。 */
export function fingerprintAuditMetadata(fingerprint: FingerprintConfig): Record<string, unknown> {
  const ua = typeof fingerprint.user_agent === "string" ? fingerprint.user_agent : "";
  const digestPayload = [
    fingerprint.enabled === false ? "0" : "1",
    String(fingerprint.os ?? ""),
    ua.trim(),
    String(fingerprint.bluetooth ?? ""),
    String(fingerprint.webrtc ?? "")
  ].join("|");
  return {
    success: true,
    enabled: fingerprint.enabled !== false,
    os: String(fingerprint.os ?? ""),
    bluetooth: String(fingerprint.bluetooth ?? ""),
    webrtc: String(fingerprint.webrtc ?? ""),
    config_digest: createHash("sha256").update(digestPayload).digest("hex").slice(0, 16),
    ua_len: ua.length,
    ua_hash: ua ? createHash("sha256").update(ua).digest("hex").slice(0, 12) : null,
    no_chat_text_logged: true,
    no_sensitive_value_logged: true
  };
}

/** 确保当前用户至少有一个默认分组；返回全部用户分组（按 sort_order、created_at）。 */
export async function ensureDefaultGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<SessionEnvGroup> {
  const existing = await prisma.sessionEnvGroup.findFirst({
    where: { tenantId, userId, isDefault: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
  });
  if (existing) return existing;

  const anyDefaultNamed = await prisma.sessionEnvGroup.findFirst({
    where: { tenantId, userId, name: DEFAULT_GROUP_NAME },
    orderBy: { createdAt: "asc" }
  });
  if (anyDefaultNamed) {
    return prisma.sessionEnvGroup.update({
      where: { id: anyDefaultNamed.id },
      data: { isDefault: true }
    });
  }

  return prisma.sessionEnvGroup.create({
    data: {
      tenantId,
      userId,
      name: DEFAULT_GROUP_NAME,
      isDefault: true,
      sortOrder: 0
    }
  });
}

export async function listGroups(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<GroupDto[]> {
  await ensureDefaultGroup(prisma, tenantId, userId);
  const rows = await prisma.sessionEnvGroup.findMany({
    where: { tenantId, userId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
  });
  return rows.map(groupDto);
}

export async function listEnvironments(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<EnvironmentDto[]> {
  const rows = await prisma.accountEnv.findMany({
    where: {
      tenantId,
      status: { not: "deleted" },
      OR: [{ ownerUserId: userId }, { assignedUserId: userId }]
    },
    orderBy: [{ createdAt: "asc" }]
  });
  return rows.map(envDto);
}

/** 同用户同名非默认分组合并：环境迁到最早一条，删掉重复行。 */
export async function dedupeNamedGroups(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<number> {
  const rows = await prisma.sessionEnvGroup.findMany({
    where: { tenantId, userId, isDefault: false },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true }
  });
  const keepByName = new Map<string, string>();
  const dupes: Array<{ id: string; keepId: string }> = [];
  for (const row of rows) {
    const key = row.name.trim().toLowerCase();
    if (!key) continue;
    const keepId = keepByName.get(key);
    if (!keepId) {
      keepByName.set(key, row.id);
      continue;
    }
    dupes.push({ id: row.id, keepId });
  }
  for (const d of dupes) {
    await prisma.accountEnv.updateMany({
      where: { tenantId, groupId: d.id },
      data: { groupId: d.keepId }
    });
    await prisma.sessionEnvGroup.delete({ where: { id: d.id } });
  }
  return dupes.length;
}

export async function bootstrapSessionEnv(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<{ groups: GroupDto[]; environments: EnvironmentDto[] }> {
  const defaultGroup = await ensureDefaultGroup(prisma, tenantId, userId);
  // 启动时清掉历史堆出来的同名分组（如大量「VIP 客户」）
  await dedupeNamedGroups(prisma, tenantId, userId);

  // 把仍无分组的环境挂到默认分组
  await prisma.accountEnv.updateMany({
    where: {
      tenantId,
      groupId: null,
      OR: [{ ownerUserId: userId }, { assignedUserId: userId }]
    },
    data: { groupId: defaultGroup.id }
  });

  const [groups, environments] = await Promise.all([
    listGroups(prisma, tenantId, userId),
    listEnvironments(prisma, tenantId, userId)
  ]);
  return { groups, environments };
}

export async function createGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  name: string
): Promise<GroupDto> {
  await ensureDefaultGroup(prisma, tenantId, userId);
  const trimmed = name.trim();
  // 同用户同名分组幂等：桌面端曾用本地假 id「g-vip」反复补传「VIP 客户」，避免继续堆重复
  const existing = await prisma.sessionEnvGroup.findFirst({
    where: { tenantId, userId, name: trimmed },
    orderBy: { createdAt: "asc" }
  });
  if (existing) return groupDto(existing);
  const max = await prisma.sessionEnvGroup.aggregate({
    where: { tenantId, userId },
    _max: { sortOrder: true }
  });
  const row = await prisma.sessionEnvGroup.create({
    data: {
      tenantId,
      userId,
      name: trimmed,
      isDefault: false,
      sortOrder: (max._max.sortOrder ?? 0) + 1
    }
  });
  return groupDto(row);
}

export async function renameGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  groupId: string,
  name: string
): Promise<GroupDto | null> {
  const row = await prisma.sessionEnvGroup.findFirst({
    where: { id: groupId, tenantId, userId }
  });
  if (!row) return null;
  const updated = await prisma.sessionEnvGroup.update({
    where: { id: row.id },
    data: { name }
  });
  return groupDto(updated);
}

export async function deleteGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  groupId: string
): Promise<"ok" | "not_found" | "default_forbidden"> {
  const row = await prisma.sessionEnvGroup.findFirst({
    where: { id: groupId, tenantId, userId }
  });
  if (!row) return "not_found";
  if (row.isDefault) return "default_forbidden";
  // 删除分组时同步软删组内会话（与「删除后不可恢复」确认文案一致）
  await prisma.$transaction([
    prisma.accountEnv.updateMany({
      where: { tenantId, groupId: row.id, status: { not: "deleted" } },
      data: { status: "deleted", groupId: null }
    }),
    prisma.sessionEnvGroup.delete({ where: { id: row.id } })
  ]);
  return "ok";
}

export async function deleteEnvironment(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  envId: string
): Promise<"ok"> {
  const existing = await assertAccessibleEnv(prisma, tenantId, userId, envId);
  // 幂等：本地-only / 已删 / 不存在 → 视为成功，避免桌面端清本地后被 404 干扰
  if (!existing || existing.status === "deleted") return "ok";
  // 释放 AccountEnv 上的协议号唯一索引；ProtocolEnvRegistry 与云端镜像保留。
  await prisma.accountEnv.update({
    where: { id: existing.id },
    data: { status: "deleted", protocolCodeHash: null, partitionRandomKey: null }
  });
  return "ok";
}

async function assertOwnedGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  groupId: string
): Promise<SessionEnvGroup | null> {
  return prisma.sessionEnvGroup.findFirst({
    where: { id: groupId, tenantId, userId }
  });
}

async function assertAccessibleEnv(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  envId: string
): Promise<AccountEnv | null> {
  return prisma.accountEnv.findFirst({
    where: {
      id: envId,
      tenantId,
      OR: [{ ownerUserId: userId }, { assignedUserId: userId }]
    }
  });
}

export async function createEnvironment(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  input: {
    id?: string;
    name: string;
    group_id?: string;
    platform?: string;
    fingerprint?: FingerprintConfig;
    proxy?: ProxyConfig;
    protocol?: ProtocolConfig;
    partition_random_key?: string | null;
  }
): Promise<
  | { ok: true; env: EnvironmentDto }
  | {
      ok: false;
      error:
        | "group_not_found"
        | "id_conflict"
        | "protocol_code_not_found"
        | "protocol_source_forbidden"
        | "invalid_partition_random_key"
        | "partition_random_key_conflict";
    }
> {
  const defaultGroup = await ensureDefaultGroup(prisma, tenantId, userId);
  let groupId = input.group_id ?? defaultGroup.id;
  const group = await assertOwnedGroup(prisma, tenantId, userId, groupId);
  if (!group) {
    if (input.group_id) return { ok: false, error: "group_not_found" };
    groupId = defaultGroup.id;
  }

  if (input.id) {
    const clash = await prisma.accountEnv.findUnique({ where: { id: input.id } });
    if (clash) return { ok: false, error: "id_conflict" };
  }

  const clone = await resolveProtocolClone(prisma, tenantId, userId, input.protocol);
  if (!clone.ok) return clone;
  const fingerprint = clone.fingerprint ?? input.fingerprint;
  const proxy = clone.proxy ?? input.proxy;
  const protocol = clone.protocol ?? input.protocol;

  let partitionRandomKey = normalizePartitionRandomKey(input.partition_random_key);
  if (input.partition_random_key !== undefined && partitionRandomKey === undefined) {
    return { ok: false, error: "invalid_partition_random_key" };
  }
  // 协议号登录：协议码即 partition 32 位码
  if (partitionRandomKey == null && protocol?.protocol_code) {
    const fromProtocol = normalizePartitionRandomKey(protocol.protocol_code);
    if (fromProtocol) partitionRandomKey = fromProtocol;
  }
  if (partitionRandomKey) {
    const keyClash = await prisma.accountEnv.findFirst({
      where: { tenantId, partitionRandomKey, status: "active", ...(input.id ? { id: { not: input.id } } : {}) },
      select: { id: true }
    });
    if (keyClash) return { ok: false, error: "partition_random_key_conflict" };
  }

  const hasMeta = fingerprint || proxy || protocol;
  const row = await prisma.accountEnv.create({
    data: {
      ...(input.id ? { id: input.id } : {}),
      tenantId,
      name: input.name,
      platform: input.platform ?? "whatsapp",
      groupId,
      ownerUserId: userId,
      assignedUserId: userId,
      status: "active",
      ...(clone.codeHash ? { protocolCodeHash: clone.codeHash } : {}),
      ...(partitionRandomKey ? { partitionRandomKey } : {}),
      ...(hasMeta
        ? {
            metadataEncrypted: metadataMerge(null, {
              fingerprint,
              proxy,
              protocol
            })
          }
        : {})
    }
  });

  // 源环境（enabled:false）：登记独立协议号，镜像查找不再依赖本行是否存活。
  if (protocol && protocol.enabled === false && protocol.protocol_code) {
    await upsertProtocolRegistry(prisma, {
      tenantId,
      userId,
      code: protocol.protocol_code,
      config: { fingerprint, proxy }
    });
  }

  return { ok: true, env: envDto(row) };
}

export async function patchEnvironment(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  envId: string,
  input: {
    name?: string;
    group_id?: string;
    fingerprint?: FingerprintConfig;
    proxy?: ProxyConfig;
    protocol?: ProtocolConfig;
    partition_random_key?: string | null;
  }
): Promise<
  | { ok: true; env: EnvironmentDto }
  | { ok: false; error: "not_found" | "group_not_found" | "invalid_partition_random_key" | "partition_random_key_conflict" }
> {
  const existing = await assertAccessibleEnv(prisma, tenantId, userId, envId);
  if (!existing) return { ok: false, error: "not_found" };

  let groupId = existing.groupId;
  if (input.group_id !== undefined) {
    const group = await assertOwnedGroup(prisma, tenantId, userId, input.group_id);
    if (!group) return { ok: false, error: "group_not_found" };
    groupId = group.id;
  }

  const metaPatch =
    input.fingerprint !== undefined || input.proxy !== undefined || input.protocol !== undefined
      ? metadataMerge(existing.metadataEncrypted, {
          fingerprint: input.fingerprint,
          proxy: input.proxy,
          protocol: input.protocol
        })
      : undefined;

  // 若 patch 携带了新的协议号（enabled:false 作为源环境），同步更新 protocolCodeHash 索引字段，
  // 并 upsert 独立 registry。
  let newProtocolCodeHash: string | undefined;
  if (input.protocol !== undefined) {
    const code = String(input.protocol.protocol_code || "").trim().toLowerCase();
    if (/^[a-f0-9]{32}$/.test(code)) {
      newProtocolCodeHash = protocolCodeHash(code);
      if (input.protocol.enabled === false) {
        let fp = input.fingerprint;
        let px = input.proxy;
        if ((!fp || !px) && existing.metadataEncrypted) {
          try {
            const meta = decryptJson<{ fingerprint?: FingerprintConfig; proxy?: ProxyConfig }>(
              existing.metadataEncrypted
            );
            fp = fp ?? meta.fingerprint;
            px = px ?? meta.proxy;
          } catch {
            /* optional */
          }
        }
        await upsertProtocolRegistry(prisma, {
          tenantId,
          userId,
          code,
          config: { fingerprint: fp, proxy: px }
        });
      }
    }
  }

  let partitionRandomKey: string | null | undefined;
  if (input.partition_random_key !== undefined) {
    partitionRandomKey = normalizePartitionRandomKey(input.partition_random_key);
    if (partitionRandomKey === undefined) return { ok: false, error: "invalid_partition_random_key" };
  } else if (newProtocolCodeHash && input.protocol?.protocol_code) {
    partitionRandomKey = normalizePartitionRandomKey(input.protocol.protocol_code) ?? undefined;
  }
  if (partitionRandomKey) {
    const keyClash = await prisma.accountEnv.findFirst({
      where: {
        tenantId,
        partitionRandomKey,
        status: "active",
        id: { not: existing.id }
      },
      select: { id: true }
    });
    if (keyClash) return { ok: false, error: "partition_random_key_conflict" };
  }

  const updated = await prisma.accountEnv.update({
    where: { id: existing.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.group_id !== undefined ? { groupId } : {}),
      ...(metaPatch !== undefined ? { metadataEncrypted: metaPatch } : {}),
      ...(newProtocolCodeHash !== undefined ? { protocolCodeHash: newProtocolCodeHash } : {}),
      ...(partitionRandomKey !== undefined ? { partitionRandomKey } : {})
    }
  });
  return { ok: true, env: envDto(updated) };
}
