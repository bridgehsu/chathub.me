import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export function resetSqliteDatabase(dbFileName: string): void {
  rmSync(join("prisma", dbFileName), { force: true });
  const migrationsDir = join("prisma", "migrations");
  const migrationDirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const dir of migrationDirs) {
    const sqlPath = join(migrationsDir, dir, "migration.sql");
    const sql = readFileSync(sqlPath, "utf8");
    execFileSync("sqlite3", [join("prisma", dbFileName)], { input: sql, stdio: ["pipe", "ignore", "pipe"] });
  }
}
