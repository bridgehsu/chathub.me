#!/usr/bin/env node
/**
 * 本地开发/单测用 SQLite 准备脚本（契约 API_CONTRACT_BATCH1_DRAFT.md §1.3：
 * 生产/staging 用 PostgreSQL，本地开发与单测继续 SQLite，按 DATABASE_URL 区分）。
 *
 * 事实源 = prisma/schema.prisma（provider=postgresql）。本脚本每次运行时派生：
 *   1. prisma/schema.sqlite.prisma —— provider 换成 sqlite，并去掉 PG 专有类型注解
 *   2. prisma/sqlite_init.sql      —— 由影子 schema 离线 diff 出的建表 SQL，单测 helper 逐库重放
 *   3. prisma generate --schema schema.sqlite.prisma —— 生成 SQLite 方言的 Prisma Client
 *
 * 用法：node scripts/prepare-sqlite.mjs（dev / test 脚本自动调用）
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const schemaPath = join(backendDir, "prisma", "schema.prisma");
const sqliteSchemaPath = join(backendDir, "prisma", "schema.sqlite.prisma");
const sqliteInitPath = join(backendDir, "prisma", "sqlite_init.sql");

const require = createRequire(import.meta.url);
const prismaCli = join(dirname(require.resolve("prisma/package.json")), "build", "index.js");

// 1. 派生影子 schema：换 provider，并去掉 SQLite 不支持的 PG native / Json / Decimal
const source = readFileSync(schemaPath, "utf8");
let swapped = source.replace(/provider\s*=\s*"postgresql"/, 'provider = "sqlite"');
if (swapped === source) {
  console.error("prepare-sqlite: schema.prisma 中未找到 provider = \"postgresql\"，请检查 datasource。");
  process.exit(1);
}
swapped = swapped
  .replace(/\s+@db\.\w+(?:\([^)]*\))?/g, "")
  .replace(/@default\(dbgenerated\("gen_random_uuid\(\)"\)\)/g, "@default(cuid())")
  .replace(/(\s+)\bDecimal(\??)/g, "$1Float$2")
  .replace(/(\s+)\bJson(\??)/g, "$1String$2")
  // PG 的 BIGSERIAL 主键在 SQLite 必须降级为 Int：SQLite 只有恰好声明为
  // `INTEGER PRIMARY KEY` 的列才是 rowid 别名并自动赋值，`BIGINT PRIMARY KEY` 不是，
  // 插入时不给 id 会直接违反 NOT NULL。仅影响 @id + autoincrement 的列。
  .replace(/(\s+)\bBigInt(\s+@id\s+@default\(autoincrement\(\)\))/g, "$1Int$2")
  .replace(/@default\(dbgenerated\("gen_random_uuid\(\)"\)\)/g, "@default(cuid())");

const header =
  "// ⚠️ 生成物，请勿手改 —— 由 scripts/prepare-sqlite.mjs 从 schema.prisma 派生（provider 换为 sqlite）。\n" +
  "// 模型变更一律改 prisma/schema.prisma。\n\n";
writeFileSync(sqliteSchemaPath, header + swapped);

const run = (args) =>
  execFileSync(process.execPath, [prismaCli, ...args], {
    cwd: backendDir,
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 20 * 1024 * 1024
  });

// 2. 离线 diff 出 SQLite 建表 SQL（单测 helper 用 sqlite3 CLI 重放）
const initSql = run(["migrate", "diff", "--from-empty", "--to-schema-datamodel", sqliteSchemaPath, "--script"]);
writeFileSync(sqliteInitPath, initSql);

// 3. 生成 SQLite 方言 client（覆盖默认输出，供 dev/test 进程 import "@prisma/client"）
run(["generate", "--schema", sqliteSchemaPath]);

console.log("prepare-sqlite: schema.sqlite.prisma + sqlite_init.sql + Prisma Client(sqlite) 已就绪");
