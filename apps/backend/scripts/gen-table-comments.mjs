#!/usr/bin/env node
/**
 * 从 PG 基线迁移的行内注释生成 COMMENT ON TABLE/COLUMN 语句，产出两处：
 *   1. 原地插入到基线迁移各表 CREATE TABLE 语句的紧后面（新库走迁移即带注释）
 *   2. prisma/pg_comments.sql —— 独立的纯 COMMENT 文件，供存量库升级时手动执行补注释
 *      （psql "$DATABASE_URL" -f prisma/pg_comments.sql，COMMENT ON 覆盖式，可重复执行）
 *
 * 事实源 = 基线迁移中的 `--` 注释：
 *   * CreateTable 与 CREATE TABLE 之间的注释行 → COMMENT ON TABLE
 *   * 列定义行尾的注释                         → COMMENT ON COLUMN
 * 行内注释改动后重跑本脚本即可：所有 COMMENT ON 行会先被清除再重新生成，可重复执行。
 *
 * 用法：node scripts/gen-table-comments.mjs [基线迁移路径]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath =
  process.argv[2] ??
  join(backendDir, "prisma", "migrations", "20260710120000_pg_baseline", "migration.sql");
const pgCommentsPath = join(backendDir, "prisma", "pg_comments.sql");

const source = readFileSync(baselinePath, "utf8");

// 清除上一次生成的内容：所有 COMMENT ON 行（含旧版脚本的 BEGIN/END 标记块），并合并多余空行
const cleaned = [];
let skippingLegacyBlock = false;
for (const line of source.split("\n")) {
  if (line.startsWith("-- BEGIN generated COMMENT ON")) { skippingLegacyBlock = true; continue; }
  if (line.startsWith("-- END generated COMMENT ON")) { skippingLegacyBlock = false; continue; }
  if (skippingLegacyBlock) continue;
  if (/^COMMENT ON (TABLE|COLUMN) /.test(line)) continue;
  if (line.trim() === "" && cleaned[cleaned.length - 1]?.trim() === "") continue;
  cleaned.push(line);
}

const esc = (s) => s.replace(/'/g, "''");
const out = [];
const standalone = [
  "-- 存量库升级补注释脚本：为已按旧基线（无 COMMENT）建库的 PG 补齐表/字段注释。",
  "-- 生成物：node scripts/gen-table-comments.mjs 生成，勿手改；与基线迁移中的 COMMENT ON 完全一致。",
  "-- 用法：psql \"$DATABASE_URL\" -f prisma/pg_comments.sql（COMMENT ON 覆盖式，可重复执行）",
];
let tables = 0;
let columns = 0;
let i = 0;
while (i < cleaned.length) {
  out.push(cleaned[i]);
  if (cleaned[i].trim() !== "-- CreateTable") { i++; continue; }

  // 收集表级描述行（CreateTable 与 CREATE TABLE 之间的 -- 行）
  const desc = [];
  let j = i + 1;
  while (j < cleaned.length && cleaned[j].startsWith("--")) {
    desc.push(cleaned[j].replace(/^--\s*/, ""));
    out.push(cleaned[j]);
    j++;
  }
  const m = cleaned[j]?.match(/^CREATE TABLE "(\w+)" \($/);
  if (!m) { i = j; continue; }
  const table = m[1];
  tables++;

  // 原样输出建表语句，同时解析列定义行尾注释
  const comments = [`COMMENT ON TABLE "${table}" IS '${esc(desc.join(" "))}';`];
  while (j < cleaned.length && !/^\);/.test(cleaned[j])) {
    const cm = cleaned[j].match(/^\s+"(\w+)" .*?,?\s+-- (.*)$/);
    if (cm && !cleaned[j].trim().startsWith("CONSTRAINT")) {
      comments.push(`COMMENT ON COLUMN "${table}"."${cm[1]}" IS '${esc(cm[2].trim())}';`);
      columns++;
    }
    out.push(cleaned[j]);
    j++;
  }
  out.push(cleaned[j]); // ");"
  out.push("");
  out.push(...comments);
  standalone.push("", `-- ${table}`, ...comments);
  i = j + 1;
}

if (tables === 0) {
  console.error(`gen-table-comments: 在 ${baselinePath} 中未解析到任何 CreateTable，请检查输入。`);
  process.exit(1);
}
writeFileSync(baselinePath, `${out.join("\n").trimEnd()}\n`);
writeFileSync(pgCommentsPath, `${standalone.join("\n")}\n`);
console.error(`gen-table-comments: ${tables} 张表 / ${columns} 个字段 → ${baselinePath}`);
console.error(`gen-table-comments: 存量库升级脚本 → ${pgCommentsPath}`);
