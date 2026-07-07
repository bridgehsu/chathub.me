import type { PrismaClient } from "@prisma/client";
import { CAPABILITY_MATRIX } from "./matrix.js";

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
