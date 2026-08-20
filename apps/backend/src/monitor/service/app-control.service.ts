import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "../../common/audit.js";
import { getPrisma } from "../../common/db.js";

export type AppControlPolicyInput = {
  name: string;
  description?: string;
  enabled: boolean;
  rules: unknown[];
};

const toDto = (policy: {
  id: string;
  name: string;
  description: string | null;
  version: string;
  enabled: boolean;
  rulesJson: string;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  id: policy.id,
  name: policy.name,
  description: policy.description,
  version: policy.version,
  enabled: policy.enabled,
  rules: JSON.parse(policy.rulesJson),
  created_at: policy.createdAt.toISOString(),
  updated_at: policy.updatedAt.toISOString()
});

export const createAppControlService = (prisma: PrismaClient = getPrisma()) => ({
  list: async (tenantId: string) =>
    (
      await prisma.monitorAppControlPolicy.findMany({
        where: { tenantId },
        orderBy: { updatedAt: "desc" }
      })
    ).map(toDto),
  create: async (
    tenantId: string,
    user: { sub: string; role: string },
    input: AppControlPolicyInput,
    audit: { ip: string; userAgent: string }
  ) => {
    let policy;
    try {
      policy = await prisma.monitorAppControlPolicy.create({
        data: {
          tenantId,
          name: input.name,
          description: input.description,
          enabled: input.enabled,
          version: randomUUID(),
          rulesJson: JSON.stringify(input.rules),
          createdBy: user.sub
        }
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") return null;
      throw error;
    }
    await writeAudit(prisma, {
      tenantId,
      userId: user.sub,
      role: user.role,
      actionType: "MONITOR_APP_CONTROL_CREATED",
      resourceType: "monitor_app_control_policy",
      resourceId: policy.id,
      metadata: { success: true, status: "pending" },
      ip: audit.ip,
      userAgent: audit.userAgent
    });
    return toDto(policy);
  },
  update: async (
    tenantId: string,
    user: { sub: string; role: string },
    id: string,
    input: Partial<AppControlPolicyInput>,
    audit: { ip: string; userAgent: string }
  ) => {
    const existing = await prisma.monitorAppControlPolicy.findFirst({ where: { id, tenantId } });
    if (!existing) return null;
    try {
      const policy = await prisma.monitorAppControlPolicy.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
          ...(input.rules !== undefined ? { rulesJson: JSON.stringify(input.rules) } : {}),
          version: randomUUID()
        }
      });
      await writeAudit(prisma, {
        tenantId,
        userId: user.sub,
        role: user.role,
        actionType: "MONITOR_APP_CONTROL_UPDATED",
        resourceType: "monitor_app_control_policy",
        resourceId: policy.id,
        metadata: { success: true },
        ip: audit.ip,
        userAgent: audit.userAgent
      });
      return toDto(policy);
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") return { conflict: true as const };
      throw error;
    }
  },
  remove: async (
    tenantId: string,
    user: { sub: string; role: string },
    id: string,
    audit: { ip: string; userAgent: string }
  ) => {
    const existing = await prisma.monitorAppControlPolicy.findFirst({ where: { id, tenantId } });
    if (!existing) return null;
    await prisma.monitorAppControlPolicy.delete({ where: { id: existing.id } });
    await writeAudit(prisma, {
      tenantId,
      userId: user.sub,
      role: user.role,
      actionType: "MONITOR_APP_CONTROL_DELETED",
      resourceType: "monitor_app_control_policy",
      resourceId: existing.id,
      metadata: { success: true },
      ip: audit.ip,
      userAgent: audit.userAgent
    });
    return { id: existing.id, status: "deleted" };
  },
  getAgentPolicy: async (deviceId: string, tokenHash: string | null) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device || !tokenHash || tokenHash !== device.agentTokenHash)
      return { authorized: false as const };
    const policies = await prisma.monitorAppControlPolicy.findMany({
      where: { tenantId: device.tenantId, enabled: true },
      orderBy: { updatedAt: "asc" }
    });
    const versions = policies.map((policy) => policy.version);
    const rules = policies.flatMap((policy) => JSON.parse(policy.rulesJson) as Array<{ action?: string }>);
    const hasAllow = rules.some((rule) => rule.action === "allow");
    const hasBlock = rules.some((rule) => rule.action === "block");
    const mode = hasAllow && !hasBlock ? "whitelist" : "blacklist";
    return {
      authorized: true as const,
      version: versions.length
        ? createHash("sha256").update(versions.join(":")).digest("hex")
        : "empty",
      mode,
      rules
    };
  },
  saveAgentStatus: async (input: {
    deviceId: string;
    tokenHash: string | null;
    version: string;
    status: "success" | "failed";
    ruleCount: number;
    engine?: "applocker" | "ntfs";
    lastError?: string;
  }) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: input.deviceId } });
    if (!device || !input.tokenHash || input.tokenHash !== device.agentTokenHash) return false;
    await prisma.monitorDevice.update({
      where: { id: device.id },
      data: {
        status: "online",
        lastSeenAt: new Date(),
        appControlVersion: input.version,
        appControlRuleCount: input.ruleCount,
        appControlAppliedAt: new Date(),
        appControlEngine: input.status === "failed" ? null : (input.engine ?? null),
        appControlError: input.status === "failed" ? (input.lastError ?? "apply_failed") : null
      }
    });
    return true;
  }
});
