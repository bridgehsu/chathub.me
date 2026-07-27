import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * 单测用 SQLite 建库：重放 prisma/sqlite_init.sql（由 scripts/prepare-sqlite.mjs
 * 从事实源 schema.prisma 离线 diff 生成；`pnpm test` 会先跑该脚本）。
 * 生产迁移是 PG 方言（prisma/migrations/），不能在 SQLite 重放，故走此单文件。
 */
export function resetSqliteDatabase(dbFileName: string): void {
  const initSqlPath = join(backendDir, "prisma", "sqlite_init.sql");
  const dbPath = join(backendDir, "prisma", dbFileName);
  if (!existsSync(initSqlPath)) {
    throw new Error("缺少 prisma/sqlite_init.sql —— 先运行 `node scripts/prepare-sqlite.mjs`（pnpm test 会自动执行）。");
  }
  rmSync(dbPath, { force: true });
  const sql = readFileSync(initSqlPath, "utf8");
  try {
    execFileSync("sqlite3", [dbPath], { input: sql, stdio: ["pipe", "ignore", "pipe"] });
    return;
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    if (e.code && e.code !== "ENOENT") throw error;
  }
  if (process.platform === "win32") {
    execFileSync(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", "pnpm exec prisma db execute --stdin --schema .\\prisma\\schema.sqlite.prisma"],
      { cwd: backendDir, input: sql, stdio: ["pipe", "ignore", "pipe"] }
    );
    return;
  }
  execFileSync(
    "pnpm",
    ["exec", "prisma", "db", "execute", "--stdin", "--schema", "./prisma/schema.sqlite.prisma"],
    { cwd: backendDir, input: sql, stdio: ["pipe", "ignore", "pipe"] }
  );
}
