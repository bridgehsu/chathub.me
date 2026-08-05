import { PrismaClient } from "@prisma/client";
import { createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";

const envText = readFileSync(new URL("../.env", import.meta.url), "utf8");
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
}
const MASTER = Buffer.from(env.HX_MASTER_KEY, "base64");
function dec(s) {
  if (!s) return null;
  try {
    const p = JSON.parse(s);
    const d = createDecipheriv("aes-256-gcm", MASTER, Buffer.from(p.iv, "base64"));
    d.setAuthTag(Buffer.from(p.tag, "base64"));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(p.ct, "base64")), d.final()]).toString("utf8"));
  } catch (e) { return `<err>`; }
}

const prisma = new PrismaClient();

async function main() {
  const rows = await prisma.auditLog.findMany({
    where: {
      createdAt: { gte: new Date("2026-08-05T09:00:00.000Z") },
      actionType: { startsWith: "ARCHIVE" }
    },
    orderBy: { createdAt: "asc" },
    select: { actionType: true, userId: true, createdAt: true, metadataEncrypted: true }
  });
  console.log("audit_rows", rows.length);
  for (const r of rows) {
    const meta = dec(r.metadataEncrypted);
    console.log(r.createdAt.toISOString(), r.actionType, "user=" + (r.userId || "").slice(0, 8), JSON.stringify(meta));
  }
}

main()
  .catch((e) => { console.error("FAIL", e?.message || e); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); });
