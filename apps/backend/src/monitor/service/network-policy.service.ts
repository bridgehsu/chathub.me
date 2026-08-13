import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "../../common/audit.js";
import { getPrisma } from "../../common/db.js";

export type NetworkPolicyInput = {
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

export const createNetworkPolicyService = (prisma: PrismaClient = getPrisma()) => ({
  list: async (tenantId: string) =>
    (
      await prisma.monitorNetworkPolicy.findMany({
        where: { tenantId },
        orderBy: { updatedAt: "desc" }
      })
    ).map(toDto),
  create: async (
    tenantId: string,
    user: { sub: string; role: string },
    input: NetworkPolicyInput,
    audit: { ip: string; userAgent: string }
  ) => {
    const policy = await prisma.monitorNetworkPolicy.create({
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
    await writeAudit(prisma, {
      tenantId,
      userId: user.sub,
      role: user.role,
      actionType: "MONITOR_NETWORK_POLICY_CREATE",
      resourceType: "monitor_network_policy",
      resourceId: policy.id,
      metadata: { success: true, rule_count: input.rules.length },
      ip: audit.ip,
      userAgent: audit.userAgent
    });
    return toDto(policy);
  },
  update: async (
    tenantId: string,
    user: { sub: string; role: string },
    id: string,
    input: Partial<NetworkPolicyInput>,
    audit: { ip: string; userAgent: string }
  ) => {
    const existing = await prisma.monitorNetworkPolicy.findFirst({ where: { id, tenantId } });
    if (!existing) return null;
    const policy = await prisma.monitorNetworkPolicy.update({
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
      actionType: "MONITOR_NETWORK_POLICY_UPDATE",
      resourceType: "monitor_network_policy",
      resourceId: policy.id,
      metadata: { success: true },
      ip: audit.ip,
      userAgent: audit.userAgent
    });
    return toDto(policy);
  },
  remove: async (
    tenantId: string,
    user: { sub: string; role: string },
    id: string,
    audit: { ip: string; userAgent: string }
  ) => {
    const existing = await prisma.monitorNetworkPolicy.findFirst({ where: { id, tenantId } });
    if (!existing) return null;
    await prisma.monitorNetworkPolicy.delete({ where: { id: existing.id } });
    await writeAudit(prisma, {
      tenantId,
      userId: user.sub,
      role: user.role,
      actionType: "MONITOR_NETWORK_POLICY_DELETE",
      resourceType: "monitor_network_policy",
      resourceId: existing.id,
      metadata: { success: true, rule_count: JSON.parse(existing.rulesJson).length },
      ip: audit.ip,
      userAgent: audit.userAgent
    });
    return { id: existing.id, status: "deleted" };
  },
  getAgentPolicy: async (deviceId: string, tokenHash: string | null) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device || !tokenHash || tokenHash !== device.agentTokenHash)
      return { authorized: false as const };
    const policies = await prisma.monitorNetworkPolicy.findMany({
      where: { tenantId: device.tenantId, enabled: true },
      orderBy: { updatedAt: "asc" }
    });
    return {
      authorized: true as const,
      version: policies.length ? policies.map((policy) => policy.version).join(":") : "empty",
      rules: policies.flatMap((policy) => JSON.parse(policy.rulesJson) as unknown[])
    };
  },
  saveAgentStatus: async (input: {
    deviceId: string;
    tokenHash: string | null;
    version: string;
    status: "success" | "failed";
    ruleCount: number;
    lastError?: string;
  }) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: input.deviceId } });
    if (!device || !input.tokenHash || input.tokenHash !== device.agentTokenHash) return false;
    await prisma.monitorDevice.update({
      where: { id: device.id },
      data: {
        status: "online",
        lastSeenAt: new Date(),
        networkPolicyVersion: input.version,
        networkPolicyRuleCount: input.ruleCount,
        networkPolicyAppliedAt: new Date(),
        networkPolicyError: input.status === "failed" ? (input.lastError ?? "apply_failed") : null
      }
    });
    return true;
  }
});
