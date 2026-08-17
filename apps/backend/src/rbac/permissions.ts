import type { PrismaClient } from "@prisma/client";
import { ALL_CAPABILITIES, CAPABILITY_MATRIX, type Capability, type Role } from "./matrix.js";

export type CapabilityMatrixDto = Record<string, Record<Role, boolean>>;

/** Agent 列固定跟随代码默认（不可通过 DB / 权限页误开）。 */
export const AGENT_MATRIX_LOCKED: Capability[] = [
  "TTS_SETTINGS_READ",
  "TTS_SETTINGS_WRITE",
  "DESKTOP_SAFETY_TOOLS_READ"
];

/** Admin 列固定、Manager/Agent 部分能力锁定的矩阵项。 */
function effectiveRoleAllowed(
  cap: Capability,
  role: Role,
  defaults: Record<Role, boolean>,
  byKey: Map<string, boolean>
): boolean {
  if (role === "Admin") return defaults.Admin;
  if (role === "Agent" && AGENT_MATRIX_LOCKED.includes(cap)) return defaults.Agent;
  const key = `${role}:${cap}`;
  return byKey.has(key) ? Boolean(byKey.get(key)) : defaults[role];
}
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
      Admin: effectiveRoleAllowed(cap, "Admin", defaults, byKey),
      Manager: effectiveRoleAllowed(cap, "Manager", defaults, byKey),
      Agent: effectiveRoleAllowed(cap, "Agent", defaults, byKey)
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
  if (role === "Agent" && AGENT_MATRIX_LOCKED.includes(capability)) {
    throw new Error("agent_capability_locked");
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
