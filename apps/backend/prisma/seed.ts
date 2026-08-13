import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/auth/password.js";
import { encryptJson, hashForLookup } from "../src/common/utils/encryption.js";
import { seedPermissions } from "../src/rbac/permissions.js";
import { seedDlpPolicies } from "../src/dlp/seed.js";

/*
 * 默认 seed：1 个 tenant + 1 个 admin + 权限矩阵。
 * admin 密码仅从 env HX_SEED_ADMIN_PASSWORD 读取（不提交真实密码）。
 */
const prisma = new PrismaClient();

async function main() {
  const adminPassword = process.env.HX_SEED_ADMIN_PASSWORD;
  if (!adminPassword) throw new Error("HX_SEED_ADMIN_PASSWORD env required for seed (do not commit real password)");

  const tenant = await prisma.tenant.upsert({
    where: { id: "seed-tenant" },
    update: {},
    create: { id: "seed-tenant", name: "HX Default Tenant", status: "active" }
  });

  const adminEmail = process.env.HX_SEED_ADMIN_EMAIL ?? "admin@hx.local";
  await prisma.user.upsert({
    where: { tenantId_username: { tenantId: tenant.id, username: "admin" } },
    update: {},
    create: {
      tenantId: tenant.id,
      username: "admin",
      nickname: "admin",
      role: "Admin",
      status: "active",
      passwordHash: await hashPassword(adminPassword),
      emailHash: hashForLookup(adminEmail),
      emailEncrypted: encryptJson(adminEmail)
    }
  });

  await seedPermissions(prisma);
  await seedDlpPolicies(prisma, tenant.id);
  console.log("[seed] tenant + admin + permission matrix + 7 default DLP policies created");
}

main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
