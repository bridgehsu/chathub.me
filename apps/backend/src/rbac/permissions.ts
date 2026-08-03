import type { PrismaClient } from "@prisma/client";
import { ALL_CAPABILITIES, CAPABILITY_MATRIX, type Capability, type Role } from "./matrix.js";

export type CapabilityMatrixDto = Record<string, Record<Role, boolean>>;

/** 把权限矩阵写入 Permission 表（seed 与测试共用）。 */
export async function seedPermissions(prisma: PrismaClient): Promise<void> {
  for (const [capability, roles] of Object.entries(CAPABILITY_MATRIX)) {
    for (const [role, allowed] of Object.entries(roles)) {
      await prisma.permission.upsert({
        where: { role_capability: { role, capability } },
        update: { allowed },
        create: { role, capability, allowed }
      });
    }
  }
}

/**
 * 从 Permission 表组装矩阵。
 * Admin 列始终取代码默认矩阵（不可被 DB 篡改）；Manager/Agent 以 DB 为准，缺行回退默认。
 */
export async function loadPermissionMatrix(prisma: PrismaClient): Promise<CapabilityMatrixDto> {
  const rows = await prisma.permission.findMany();
  const byKey = new Map(rows.map((r) => [`${r.role}:${r.capability}`, r.allowed]));
  const matrix: CapabilityMatrixDto = {};
  for (const cap of ALL_CAPABILITIES) {
    const defaults = CAPABILITY_MATRIX[cap];
    matrix[cap] = {
      Admin: defaults.Admin,
      Manager: byKey.has(`Manager:${cap}`) ? Boolean(byKey.get(`Manager:${cap}`)) : defaults.Manager,
      Agent: byKey.has(`Agent:${cap}`) ? Boolean(byKey.get(`Agent:${cap}`)) : defaults.Agent
    };
  }
  return matrix;
}

/** Admin 修改 Manager/Agent 某能力；递增该角色全部用户的 permission_version。 */
export async function setRoleCapability(input: {
  prisma: PrismaClient;
  role: "Manager" | "Agent";
  capability: Capability;
  allowed: boolean;
}): Promise<{ role: string; capability: string; allowed: boolean; users_bumped: number }> {
  const { prisma, role, capability, allowed } = input;
  if (!ALL_CAPABILITIES.includes(capability)) {
    throw new Error("unknown_capability");
  }
  await prisma.permission.upsert({
    where: { role_capability: { role, capability } },
    update: { allowed },
    create: { role, capability, allowed }
  });
  const bumped = await prisma.user.updateMany({
    where: { role },
    data: { permissionVersion: { increment: 1 } }
  });
  return { role, capability, allowed, users_bumped: bumped.count };
}
