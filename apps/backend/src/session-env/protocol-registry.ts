/**
 * 协议号独立登记：镜像 / login-state / clone 配置与 AccountEnv 解耦。
 */
import type { AccountEnv, PrismaClient, ProtocolEnvRegistry } from "@prisma/client";
import { createHash } from "node:crypto";
import { decryptJson, encryptJson } from "../common/utils/encryption.js";
import type { FingerprintConfig, ProxyConfig } from "./service.js";

export type PartitionSnapshotIndex = {
  storage_key: string;
  size_bytes: number;
  sha256: string;
  platform: string;
  created_at: string;
};

export type ProtocolRegistryConfig = {
  fingerprint?: FingerprintConfig;
  proxy?: ProxyConfig;
};

export function hashProtocolCode(code: string): string {
  return createHash("sha256").update(code.trim().toLowerCase()).digest("hex");
}

export async function findRegistryForUser(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  code: string
): Promise<ProtocolEnvRegistry | null> {
  return prisma.protocolEnvRegistry.findFirst({
    where: {
      tenantId,
      protocolCodeHash: hashProtocolCode(code),
      ownerUserId: userId
    }
  });
}

export async function upsertProtocolRegistry(
  prisma: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    code: string;
    config?: ProtocolRegistryConfig;
  }
): Promise<ProtocolEnvRegistry> {
  const protocolCodeHash = hashProtocolCode(input.code);
  const configEncrypted =
    input.config && (input.config.fingerprint || input.config.proxy)
      ? encryptJson({
          ...(input.config.fingerprint ? { fingerprint: input.config.fingerprint } : {}),
          ...(input.config.proxy ? { proxy: input.config.proxy } : {})
        })
      : undefined;

  const existing = await prisma.protocolEnvRegistry.findUnique({ where: { protocolCodeHash } });
  if (existing) {
    if (existing.tenantId !== input.tenantId) {
      // 全局 unique hash 被其他租户占用时不覆盖；调用方应视为不可用。
      return existing;
    }
    return prisma.protocolEnvRegistry.update({
      where: { id: existing.id },
      data: {
        ownerUserId: input.userId,
        ...(configEncrypted !== undefined ? { configEncrypted } : {})
      }
    });
  }

  return prisma.protocolEnvRegistry.create({
    data: {
      tenantId: input.tenantId,
      protocolCodeHash,
      ownerUserId: input.userId,
      ...(configEncrypted !== undefined ? { configEncrypted } : {})
    }
  });
}

/** 从仍带 protocolCodeHash 的 AccountEnv 回填 registry（旧数据兼容）。 */
export async function ensureRegistryFromLegacyEnv(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  code: string
): Promise<ProtocolEnvRegistry | null> {
  const hash = hashProtocolCode(code);
  const existing = await findRegistryForUser(prisma, tenantId, userId, code);
  if (existing) return existing;

  const source = await prisma.accountEnv.findFirst({
    where: {
      tenantId,
      protocolCodeHash: hash,
      OR: [{ ownerUserId: userId }, { assignedUserId: userId }]
    }
  });
  if (!source) return null;

  let snapshotEncrypted: string | undefined;
  let loginStateEncrypted: string | undefined;
  let configEncrypted: string | undefined;
  if (source.metadataEncrypted) {
    try {
      const meta = decryptJson<{
        partition_snapshot?: PartitionSnapshotIndex;
        wa_login_state?: { cookies?: unknown[]; updated_at?: string };
        fingerprint?: FingerprintConfig;
        proxy?: ProxyConfig;
      }>(source.metadataEncrypted);
      if (meta.partition_snapshot?.storage_key) {
        snapshotEncrypted = encryptJson(meta.partition_snapshot);
      }
      if (Array.isArray(meta.wa_login_state?.cookies) && meta.wa_login_state.cookies.length > 0) {
        loginStateEncrypted = encryptJson({
          cookies: meta.wa_login_state.cookies,
          updated_at: meta.wa_login_state.updated_at || new Date().toISOString()
        });
      }
      if (meta.fingerprint || meta.proxy) {
        configEncrypted = encryptJson({
          ...(meta.fingerprint ? { fingerprint: meta.fingerprint } : {}),
          ...(meta.proxy ? { proxy: meta.proxy } : {})
        });
      }
    } catch {
      /* corrupt legacy metadata: still create empty registry ownership */
    }
  }

  const ownerUserId = source.ownerUserId || source.assignedUserId || userId;
  const clash = await prisma.protocolEnvRegistry.findUnique({ where: { protocolCodeHash: hash } });
  if (clash) {
    if (clash.tenantId !== tenantId || clash.ownerUserId !== userId) return null;
    return prisma.protocolEnvRegistry.update({
      where: { id: clash.id },
      data: {
        ...(snapshotEncrypted && !clash.snapshotEncrypted ? { snapshotEncrypted } : {}),
        ...(loginStateEncrypted && !clash.loginStateEncrypted ? { loginStateEncrypted } : {}),
        ...(configEncrypted && !clash.configEncrypted ? { configEncrypted } : {})
      }
    });
  }

  return prisma.protocolEnvRegistry.create({
    data: {
      tenantId,
      protocolCodeHash: hash,
      ownerUserId,
      ...(snapshotEncrypted ? { snapshotEncrypted } : {}),
      ...(loginStateEncrypted ? { loginStateEncrypted } : {}),
      ...(configEncrypted ? { configEncrypted } : {})
    }
  });
}

/** 解析 registry；若无则尝试从旧 AccountEnv 回填。 */
export async function resolveRegistryForUser(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  code: string
): Promise<ProtocolEnvRegistry | null> {
  const owned = await findRegistryForUser(prisma, tenantId, userId, code);
  if (owned) return owned;
  return ensureRegistryFromLegacyEnv(prisma, tenantId, userId, code);
}

export function readRegistrySnapshot(row: ProtocolEnvRegistry): PartitionSnapshotIndex | null {
  if (!row.snapshotEncrypted) return null;
  try {
    const snap = decryptJson<PartitionSnapshotIndex>(row.snapshotEncrypted);
    return snap?.storage_key ? snap : null;
  } catch {
    return null;
  }
}

export function readRegistryLoginCookies(row: ProtocolEnvRegistry): unknown[] | null {
  if (!row.loginStateEncrypted) return null;
  try {
    const state = decryptJson<{ cookies?: unknown[] }>(row.loginStateEncrypted);
    return Array.isArray(state.cookies) && state.cookies.length > 0 ? state.cookies : null;
  } catch {
    return null;
  }
}

export function readRegistryConfig(row: ProtocolEnvRegistry): ProtocolRegistryConfig {
  if (!row.configEncrypted) return {};
  try {
    return decryptJson<ProtocolRegistryConfig>(row.configEncrypted);
  } catch {
    return {};
  }
}

export async function saveRegistrySnapshot(
  prisma: PrismaClient,
  registryId: string,
  snapshot: PartitionSnapshotIndex
): Promise<void> {
  await prisma.protocolEnvRegistry.update({
    where: { id: registryId },
    data: { snapshotEncrypted: encryptJson(snapshot) }
  });
}

export async function saveRegistryLoginState(
  prisma: PrismaClient,
  registryId: string,
  cookies: unknown[]
): Promise<void> {
  await prisma.protocolEnvRegistry.update({
    where: { id: registryId },
    data: {
      loginStateEncrypted: encryptJson({
        cookies,
        updated_at: new Date().toISOString()
      })
    }
  });
}

/** 仍存活、带同 hash 的源环境（兼容旧数据 clone）。 */
export async function findActiveSourceEnv(
  prisma: PrismaClient,
  tenantId: string,
  code: string
): Promise<AccountEnv | null> {
  return prisma.accountEnv.findFirst({
    where: {
      tenantId,
      protocolCodeHash: hashProtocolCode(code),
      status: { not: "deleted" }
    }
  });
}
