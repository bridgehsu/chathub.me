# HX Translator — MVP 3 回滚方案

> 目标：任何时刻可把 WhatsApp 气泡恢复为**未替换的原生展示**，并可整体下线 MVP 3 能力。

---

## 1. 运行期回滚（气泡级 / 会话级）
- **气泡级**：`restoreBubble(bubble)` 用内存快照还原文本容器子树，移除所有 `data-hx-*`。
- **会话级 / 全局**：`restoreAll()` 遍历已处理气泡还原；清空处理标记与内存快照。
- **开关**：关闭「HX 气泡替换」开关 → 自动 `restoreAll()` → 恢复原 WhatsApp 展示（M3.5）。

## 2. 注入脚本版本化回滚
- DOM Adapter 脚本带 `adapterVersion`；保留上一稳定版本，可一键回滚注入版本。
- 注入失败 / selector 整体失效 → 不替换，保持原生展示，输出诊断。

## 3. 特性开关（构建/启动级）
- `HX_BUBBLE_REPLACE_ENABLED`（默认可控）：关闭时 Adapter 仅采样诊断、**不替换**。
- `HX_WA_ENABLED`（MVP 2）：关闭时回退 MVP 1 mock 聊天区。
- 两级开关独立：可「加载 WhatsApp 但不替换气泡」。

## 4. 版本控制回滚
- MVP 3 实现为增量 commit；可 `git revert` 到 MVP 2（`e7d49a8`）状态：WhatsApp 登录壳保留、无任何气泡替换。
- session 分区数据不受代码回滚影响（登录态保留）。

## 5. 失败安全（fail-safe）
- 替换路径任一异常 → 该气泡 `rejectWithReason()` + 保持原生展示；不连带破坏其它气泡。
- 检测到 overlay/absolute 注入（自检失败）→ 立即停止替换并 `restoreAll()`，输出 `overlay_detected=true` 诊断。
- 检测到任何发送/插入路径（send-guard）→ 构建失败，阻止合入。

## 6. 数据安全回滚
- 内存快照仅驻进程内存，进程退出即释放；不落盘、不导出。
- 任何回滚不写聊天正文到日志/磁盘。

## 7. 回滚验收
- 关闭开关后：DOM 中无 `data-hx-*` 残留、气泡文本 = 原生原文、原生交互正常。
- `restored_count` 与 `processed_count` 一致；`overlay_detected=false`。
