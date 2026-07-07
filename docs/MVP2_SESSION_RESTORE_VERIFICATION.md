# HX Translator — MVP 2 / M2.7 WhatsApp 登录态端到端恢复验证

> 日期：2026-06-29 · 结论：**PASS** · 测试账号：用户 WhatsApp 测试号（仅测试聊天）

---

## 1. 目标
把 MVP 2 的「存储层持久化已验证」升级为「端到端 WhatsApp 登录态恢复已验证」。

## 2. 验证步骤（真机）
1. 启动 HX Translator → WhatsApp WebContentsView 加载 `web.whatsapp.com`。
2. 显示「扫描登录」二维码 → **用户用 WhatsApp 测试号扫码**。
3. 进入 WhatsApp 主界面（聊天列表 + 测试会话）。
4. **完全关闭** HX Translator（确认所有 Electron 进程退出、释放 IndexedDB 锁）。
5. **全新进程**重新启动 HX Translator（独立 process，非热重载）。
6. 容器从持久分区 `persist:hx-whatsapp-default` 恢复 → **无需再次扫码**。
7. 重复 4–6 一次（共两次全新进程重启）。

## 3. 证据（隐私安全口径）
> 红线：不读取/不导出真实聊天正文。因此**不提交**含真实聊天内容的截图；以「只读计数诊断」为权威证据。

### 3.1 只读诊断（权威证据，counts-only，无聊天正文）
两次全新进程重启，注入版本化只读脚本（`wa-diag-1.0.0`）结果一致：
| 字段 | 值 |
|------|----|
| `is_whatsapp_loaded` | **true** |
| `#pane-side` / `[data-testid="chat-list"]` / `div[aria-label][role="grid"]` | 命中 1 |
| `candidate_message_count` | 9 |
| `candidate_text_node_count` | 53 |
| `candidate_input_count` | 3 |
| `candidate_send_button_count` | 0 |
| `warnings` | [] |
| `no_dom_mutation_confirmed` / `no_send_action_confirmed` | true |

→ 全新进程在**未重新扫码**的前提下恢复了 WhatsApp 主界面（聊天列表 + 已打开测试会话）。
文件：`docs/evidence/mvp2-logged-in-diagnostic.json`（restart #1）。

### 3.2 HX 外壳截图（不含聊天内容）
`docs/evidence/mvp2-logged-in-hx-chrome.png`：React 窗口截图（不含原生 WhatsApp 内容），WA 控制条显示：
- 状态 **已加载**
- URL **web.whatsapp.com**
- 标题 **(16) WhatsApp** —— 标题中的未读角标 `(16)` **仅在登录态出现**（二维码页无未读），间接佐证已登录。

### 3.3 存储层持久化（机械验证）
分区 `~/Library/Application Support/@hx/desktop/Partitions/hx-whatsapp-default` 含 `Cookies` / `IndexedDB(https_web.whatsapp.com_0.indexeddb.leveldb)` / `Local Storage` / `Service Worker`，跨重启落盘保留。WhatsApp 登录密钥即存于该 IndexedDB。

## 4. 截图隐私处理说明
- 已登录主界面/会话的原始截图含真实聊天内容；最初尝试像素化后仍可见会话结构，**不符合隐私红线**，故 **从仓库移除**，原始件仅用于本机瞬时确认、未提交、已清除。
- 验证不依赖阅读聊天正文：登录态由 **only-counts 诊断** 与 **标题未读角标** 共同证明。

## 5. 红线核对（M2.7）
- [x] 不读取真实聊天正文（仅计数诊断）
- [x] 不导出聊天内容（含截图，不提交真实聊天画面）
- [x] 不点击发送按钮 / 不插入输入框 / 不翻译 / 不脱敏真实气泡 / 不改 DOM / 不替换气泡 / 不入库
- [x] 聊天正文不进任何日志；URL 仅 host

## 6. 验收字段（写入 MVP2_ACCEPTANCE.json）
- `session_restore_storage_verified = true`
- `session_restore_end_to_end_verified = true`
- `whatsapp_logged_in_main_ui_verified = true`
- `overall = pass`

## 7. 结论
**端到端 WhatsApp 登录态恢复 PASS。** 两次全新进程重启均免扫码恢复登录主界面（只读诊断佐证），存储层持久化机械验证通过，全程未触碰聊天正文与发送路径。可进入 MVP 3。
