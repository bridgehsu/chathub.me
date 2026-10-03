#!/usr/bin/env node
/*
 * Send Guard 静态扫描（MVP 2）。整文件共现分析（跨行有效）。
 * 命中即退出码 1 → 构建失败。不误伤 IPC 的 webContents.send 与只读诊断（仅 selector 计数、无 click/mutation）。
 * 扫描目标是 apps/desktop；脚本放在 apps/backend/scripts 便于集中运维脚本。
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const ROOTS = [
  join(REPO_ROOT, "apps/desktop/electron"),
  join(REPO_ROOT, "apps/desktop/src")
];
const EXCLUDE = ["send-guard-scan.mjs"];
// jsdom-only 测试与 fixture：从不注入 WhatsApp 页面（仅 vitest 内运行）。被注入的 builder 函数仍在生产模块中被扫描。
const SKIP_DIRS = new Set(["__tests__", "__fixtures__"]);
const exts = new Set([".ts", ".tsx"]);

/*
 * M3.9 受控例外（唯一 vetted 文件）：wa-send-guard.ts 经产品负责人显式授权做「敏感 → 占位符替换 + 占位符自动发送」。
 * 仅对该文件放行下列三条规则，但**强制要求**安全门禁标记齐全；缺任一 → 失败。其余文件规则不变。
 * simulate_enter_dispatch 对所有文件（含 vetted）一律禁止。
 */
const VETTED = {
  "wa-send-guard.ts": {
    allow: new Set(["send_selector_with_click", "input_selector_with_mutation", "exec_insert_text"]),
    // 必须存在的安全门禁标记（防止有人剥掉门禁后仍通过扫描）
    required: [
      { name: "placeholder_only_gate", re: /composeIsPlaceholderOnly/ },
      { name: "placeholder_constant", re: /SEND_GUARD_PLACEHOLDER/ },
      { name: "prevent_default_block", re: /preventDefault/ },
      { name: "detect_before_send", re: /detectOutboundSensitiveTypes/ },
      { name: "stop_immediate_propagation", re: /stopImmediatePropagation/ },
      { name: "no_original_sent_flag", re: /original_sent_to_platform/ }
    ]
  }
};
const vettedKey = (p) => Object.keys(VETTED).find((k) => p.endsWith("/" + k) || p.endsWith(k));

// WhatsApp 发送按钮 / 输入框 选择器（兼容字符串中的转义引号）
const SEND_SELECTOR = /data-testid=\\?["']?send\\?["']?|data-icon=\\?["']?send\\?["']?|aria-label=\\?["'][^"'\\]*[Ss]end/;
const INPUT_SELECTOR = /conversation-compose-box-input|footer[^\n]*contenteditable/;
const CLICK = /\.click\s*\(/;
const MUTATION = /\.(value|textContent|innerHTML|innerText)\s*=|insertAdjacentHTML|appendChild|execCommand/;
const ENTER_DISPATCH = /dispatchEvent\s*\([\s\S]{0,120}KeyboardEvent|new\s+KeyboardEvent[\s\S]{0,160}dispatchEvent/;
const EXEC_INSERT = /execCommand\s*\(\s*["']insertText["']/;

function walk(dir) {
  const out = [];
  let entries;
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries) {
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) { if (!SKIP_DIRS.has(e)) out.push(...walk(p)); }
    else if (exts.has(extname(p)) && !p.endsWith(".d.ts") && !EXCLUDE.some((x) => p.endsWith(x))) out.push(p);
  }
  return out;
}

const files = ROOTS.flatMap(walk);
const findings = [];
const vettedFiles = [];
for (const f of files) {
  const t = readFileSync(f, "utf8");
  const hasSendSel = SEND_SELECTOR.test(t);
  const hasInputSel = INPUT_SELECTOR.test(t);
  const hasClick = CLICK.test(t);
  const hasMutation = MUTATION.test(t);

  const vk = vettedKey(f);
  const vet = vk ? VETTED[vk] : null;
  const allow = vet ? vet.allow : new Set();
  const push = (rule) => { if (!allow.has(rule)) findings.push({ file: f, rule }); };

  if (hasSendSel && hasClick) push("send_selector_with_click");
  if (hasInputSel && hasMutation) push("input_selector_with_mutation");
  if (ENTER_DISPATCH.test(t)) findings.push({ file: f, rule: "simulate_enter_dispatch" }); // 永禁，vetted 也不放行
  if (EXEC_INSERT.test(t)) push("exec_insert_text");

  // vetted 文件必须保留全部安全门禁标记，否则视为绕过 → 失败
  if (vet) {
    const missing = vet.required.filter((r) => !r.re.test(t)).map((r) => r.name);
    vettedFiles.push({ file: f, allowed: [...allow], required_markers_present: missing.length === 0, missing_markers: missing });
    for (const m of missing) findings.push({ file: f, rule: "vetted_send_guard_missing_safety_marker:" + m });
  }
}

const result = {
  scanned_files: files.length,
  rules: ["send_selector_with_click", "input_selector_with_mutation", "simulate_enter_dispatch", "exec_insert_text", "vetted_send_guard_missing_safety_marker"],
  vetted_files: vettedFiles,
  findings,
  pass: findings.length === 0,
  ts: new Date().toISOString()
};
try {
  writeFileSync(join(REPO_ROOT, "docs/evidence/send_guard_static_scan.json"), JSON.stringify(result, null, 2));
} catch { /* optional */ }

if (findings.length > 0) {
  console.error("[send-guard] FAIL — 潜在发送/插入路径（整文件共现）：");
  for (const x of findings) console.error(`  ${x.file} [${x.rule}]`);
  process.exit(1);
}
console.log(`[send-guard] PASS — 扫描 ${files.length} 个文件，无发送/插入路径。`);
