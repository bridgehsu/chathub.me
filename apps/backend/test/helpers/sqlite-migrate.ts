import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * 单测用 SQLite 建库：重放 prisma/sqlite_init.sql（由 scripts/prepare-sqlite.mjs
 * 从事实源 schema.prisma 离线 diff 生成；`pnpm test` 会先跑该脚本）。
 * 生产迁移是 PG 方言（prisma/migrations/），不能在 SQLite 重放，故走此单文件。
 */
export function resetSqliteDatabase(dbFileName: string): void {
  const initSqlPath = join("prisma", "sqlite_init.sql");
  if (!existsSync(initSqlPath)) {
    throw new Error("缺少 prisma/sqlite_init.sql —— 先运行 `node scripts/prepare-sqlite.mjs`（pnpm test 会自动执行）。");
  }
  rmSync(join("prisma", dbFileName), { force: true });
  const sql = readFileSync(initSqlPath, "utf8");
  execFileSync("sqlite3", [join("prisma", dbFileName)], { input: sql, stdio: ["pipe", "ignore", "pipe"] });
}
