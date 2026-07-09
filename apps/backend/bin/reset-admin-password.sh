#!/usr/bin/env bash
set -euo pipefail

ADMIN_USERNAME="${ADMIN_USERNAME:-admin}"
COMPOSE_SERVICE="${COMPOSE_SERVICE:-backend}"

usage() {
  cat <<'EOF'
Usage:
  NEW_PASS='new-password' ./bin/reset-admin-password.sh
  ./bin/reset-admin-password.sh 'new-password'

Optional env:
  COMPOSE_SERVICE=backend
  ADMIN_USERNAME=admin
EOF
}

NEW_PASS="${1:-${NEW_PASS:-}}"
if [[ -z "${NEW_PASS}" ]]; then
  usage >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required but not installed." >&2
  exit 1
fi

if ! docker compose ps >/dev/null 2>&1; then
  echo "docker compose is not available in this directory or no compose project is active." >&2
  exit 1
fi

echo "Resetting password for ${ADMIN_USERNAME} in service ${COMPOSE_SERVICE}"

docker compose exec -T \
  -e NEW_PASS="${NEW_PASS}" \
  -e ADMIN_USERNAME="${ADMIN_USERNAME}" \
  "${COMPOSE_SERVICE}" \
  node --input-type=module -e '
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { seedPermissions } from "./dist/src/rbac/permissions.js";
import { seedDlpPolicies } from "./dist/src/dlp/seed.js";

const prisma = new PrismaClient();
const adminUsername = process.env.ADMIN_USERNAME ?? "admin";
const newPass = process.env.NEW_PASS;

if (!newPass) throw new Error("NEW_PASS missing");

const hash = await bcrypt.hash(newPass, 12);
const existing = await prisma.user.findFirst({
  where: { username: adminUsername },
  select: { id: true }
});
let tenant = await prisma.tenant.findFirst({ select: { id: true } });

if (!tenant) {
  tenant = await prisma.tenant.create({
    data: { id: "seed-tenant", name: "HX Default Tenant", status: "active" },
    select: { id: true }
  });
  console.log(`created tenant ${tenant.id}`);
}

if (existing) {
  await prisma.user.update({
    where: { id: existing.id },
    data: { passwordHash: hash, status: "active", role: "Admin" }
  });
  console.log(`updated admin user ${existing.id}`);
} else {
  const created = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      username: adminUsername,
      role: "Admin",
      status: "active",
      passwordHash: hash
    },
    select: { id: true }
  });
  console.log(`created admin user ${created.id}`);
}

await seedPermissions(prisma);
await seedDlpPolicies(prisma, tenant.id);

await prisma.$disconnect();
'

echo "Done. Restart the backend service if needed:"
echo "  docker compose restart ${COMPOSE_SERVICE}"
