# MVP3 真机验收（M3.9 / M3.10 / M3.11）— Operator Runbook

> 状态：**待人工 operator 执行**。Agent 无法进行真机验收（无法扫码登录 WhatsApp 测试号、无法作为对方收消息、不得自动发真实消息）。
> 自动化层（typecheck/lint/build/单测/注入自包含/静态扫描）已全绿；真机层必须由人工在**测试会话**完成。
> 红线：仅测试号 + 测试会话 + 合成数据；不接真实客户；evidence 只允许 JSON-only；**禁止**全景 WhatsApp 截图 / `#pane-side` 截图 / 任何原文（手机号/邮箱/卡号/加密地址/助记词）/ DOM HTML / 聊天正文上传。

---

## 0. 准备
1. 本地 dev backend：`apps/backend` 配好 `.env`（已存在）→ `pnpm --filter @hx/backend seed`（需 `HX_SEED_ADMIN_PASSWORD`）→ `pnpm --filter @hx/backend dev`。seed 会写入 7 条默认 DLP 规则。
2. 启动桌面客户端（已构建）：`~/Desktop/HX Translator.app` 或 `pnpm --filter @hx/desktop start`。用**测试号**扫码登录，进入一个**测试会话**（对方为你自己的另一台测试设备/测试号）。
3. 运行前先 kill 旧 electron 进程，确认 WhatsApp 分区锁空闲（并发会损坏 session）。
4. 合成测试数据（**不要用真实号码**）：
   - 手机号：`+1 415 555 0132`（合成）
   - 银行卡：`4111 1111 1111 1111`（Visa 测试卡，Luhn 通过）
   - 加密地址：ETH `0xabcdef0123456789abcdef0123456789abcdef01` / TRON `TJRyWwFs9wTFGZg3JbrVriFbNfCug5tDeC` / BTC `1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2`
   - 助记词：`abandon ability able about above absent absorb abstract absurd abuse access accident`
   - 普通文本：`see you tomorrow near the cafe`

---

## 1. M3.9 发送替换为 🔒
WhatsApp 控制条点「发送保护 → 启用」（测试会话确认弹窗）。若拦截不生效，先点「诊断」看 `layer1_match`（compose/send 是否命中 selector）。
逐项在 compose 输入合成数据 → 按 Enter 或点发送：
| 用例 | 期望 |
|---|---|
| 手机号 | 原号**未发出**；outgoing 气泡=🔒；对方只收到🔒；audit=`SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER` |
| 银行卡 | 原卡号未发出；对方收🔒；后台报警 |
| ETH/TRON/BTC | 原地址未发出；对方收🔒；后台报警 |
| 助记词 | 原助记词未发出；对方收🔒；severity=critical |
| 普通文本 | 不替换、正常发送、不破坏原生 |
| backend down（停 dev backend）| 原文仍不发出；🔒 策略仍生效或完全阻止；metadata 入本地队列 |
观察「占位符已发 / 拦截」计数与「后台报警 待同步/已同步」。**不要截全景图**；如需留证只截 HX 控制条状态区（不含聊天内容）。

## 2. M3.10 最近10条数字锁定
点「最近10条数字 DLP 锁定 → 启用」。在测试会话制造最近10条内：
| 用例 | 期望 |
|---|---|
| 连续 10+ 位阿拉伯数字 | 会话锁定；输入/发送/Enter/粘贴被阻；后台报警 |
| `one two three four five six seven eight nine` | 锁定 |
| `1 two 3 four 5 six 7 eight 9` | 锁定（混合） |
| 拆分（A `one two three` / B `four five six` / C `seven eight nine`）| 锁定（SPLIT）；不重复刷屏报警 |
| 切走再切回 | 仍锁定；不重复报警 |
| Admin 解锁(dev) | 风险仍在→拒绝或立即重锁；移除风险消息后可解锁 |

## 3. M3.11 三级后台可配置
后台（dev backend，Admin 登录）通过 `POST /dlp/policies` 新增：
- `keyword=testlock, level=LEVEL_1_LOCK_CHAT, actions=[lock_chat]`
- `keyword=testreplace, level=LEVEL_2_REPLACE_AND_ALERT, placeholder=🔒, actions=[replace_with_placeholder]`
- `keyword=testalert, level=LEVEL_3_ALERT_ONLY, actions=[alert_only]`
客户端刷新规则后在测试会话验证：
| 用例 | 期望 |
|---|---|
| `testlock` | 锁会话；后台报警；不能继续发 |
| `testreplace` | 原文不发；对方收🔒；metadata 仅 rule_id/hash/type/counts |
| `testalert` | 不拦不替不锁；仅报警统计 |
| 同时含 testlock+testreplace | 取最高 = Level 1 锁定；记录所有 rule_ids；不重复报警 |
| RBAC | Admin 可增删改启停；Manager 只读；Agent 不可见规则配置 |
| 禁用规则 | 禁用后不再触发 |

---

## 4. 收集证据（JSON-only，自动）
1. 复制 `docs/evidence/_real-device-observations.json`，按真机观察把每项填 `true`/`false`（失败填 `failed_reason` + 三层根因）。填 `operator` 与 `date`。
2. 运行收集器（从 metadata-only 本地队列 + 你的观察生成证据，自动做明文泄漏扫描，命中即中止）：
   ```
   node scripts/m3-real-device-collect.mjs            # 自动找 userData 队列
   node scripts/m3-real-device-collect.mjs --queues "<userData 目录>"
   ```
   产出：`docs/evidence/m3-9/10/11-real-device-*.json` + 更新 `MVP3_9/10/11_ACCEPTANCE.json` 真机字段 + `docs/MVP3_REAL_DEVICE_ACCEPTANCE.json`。
3. 全部 `true` → `overall=pass`；任一 `false` → `overall=fail`（含 failed_reason）；未填 → `pending_operator`。

## 5. 质量门禁（真机后复跑）
```
pnpm typecheck && pnpm lint && pnpm build && node scripts/send-guard-scan.mjs
pnpm --filter @hx/desktop test && pnpm --filter @hx/backend test
```
no-overlay 检查：M3.9/M3.10 锁定层与替换均为「就地/安全锁定层」，真机点客户端「运行诊断」确认无 overlay/遮罩（`overlay_detected=false`）。

## 6. 结论门槛
`MVP3_REAL_DEVICE_ACCEPTANCE.json` `overall=pass` 且 `m3_9/10/11_real_device_pass=true` 才算真机验收完成、`can_return_to_m4_6=true`。否则保持 `pending_operator` / `fail`，先修复（含三层根因 + 修复 commit）再复验。

> 当前自动生成版本：`overall=pending_operator`（队列未找到、观察未填）。Agent 不代填、不臆造真机结果。
