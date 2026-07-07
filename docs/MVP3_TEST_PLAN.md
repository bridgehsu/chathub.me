# HX Translator — MVP 3 测试计划

> 强约束：debugging-and-error-recovery、send-guard、privacy-redaction、platform-dom-adapter。
> 环境：macOS 真机，已登录 WhatsApp **测试号**，**仅测试聊天**。

---

## 1. 测试类型
| 类型 | 内容 |
|------|------|
| 静态门禁 | typecheck / lint / build / **send-guard 静态扫描** / **no-overlay 静态扫描** |
| 单元 | 脱敏引擎（M3.3）；fingerprint 稳定性；分类逻辑 |
| 真机功能 | 采样(M3.1)、识别(M3.2)、替换(M3.4)、开关/恢复(M3.5) |
| 红线 | 无 overlay、无发送、无插入、不读正文入日志、幂等、可逆、保留原生交互 |

## 2. 用例

### M3.1 只读采样
- 登录态打开测试会话 → 运行采样 → `mvp3-dom-sampling.json`（白名单字段）。
- 断言：`is_whatsapp_loaded=true`、各候选计数合理、`no_dom_mutation_confirmed=true`、`no_chat_text_logged=true`、无正文。

### M3.2 Adapter 基础（不替换）
- `findMessageBubbles()` 命中多条；`getBubbleTextContainer()` 返回文本容器；`classifyBubbleType()` 正确分文本/图片/引用/reaction。
- `createMessageFingerprint()` 同消息稳定、不同消息相异。
- 故意破坏一个 selector → `rejectWithReason()` 记录 reason，不改 DOM。

### M3.3 脱敏单测
- 手机号/邮箱/地址/银行卡/加密地址/助记词 正例+边界，全过；日志无明文；产出 redaction-test-report（合成样例）。

### M3.4 原气泡内替换
- 开启 → 文本气泡内显示「脱敏原文 / 分隔线 / mock 译文」。
- **无 overlay**：运行期断言 + 静态扫描通过；译文/分隔元素在原气泡容器内、非 absolute/fixed。
- 保留：时间戳、已读、引用、图片、emoji、reaction、复制选区、原生滚动。
- 截图（脱敏）：before / after / restored。

### M3.5 开关/恢复
- 关闭 → `restoreAll()` 恢复原展示；重复开启**不叠加**（幂等）；滚动后新气泡可处理；不破坏滚动/复制。

## 3. 三层根因（遇错必用）
L1 表象 → L2 直接根因 → L3 系统根因 → 修复 → 重验。

## 4. 证据（脱敏）
- `mvp3-dom-sampling.json`、`mvp3-bubble-before.png`、`mvp3-bubble-after-redacted-mock-translation.png`、`mvp3-bubble-restored.png`、`mvp3-no-overlay-scan.json`、`mvp3-send-guard-scan.json`、`BUBBLE_REPLACEMENT_DIAGNOSTIC.json`。
- **截图脱敏**：所有 after 截图中的气泡文本必须是 HX 脱敏后内容（手机号/邮箱等已掩码）；若仍含真实可识别信息，按 M2.7 口径不提交原始件、以诊断 JSON 为权威证据。

## 5. 通过标准
`MVP3_ACCEPTANCE.json` `overall=pass`，且：
`no_overlay_bubble_translation / in_bubble_replacement_pass / reversible_restore_pass / idempotent_processing_pass / no_real_send_logic / no_auto_send_logic / no_chat_text_logged = true`；脱敏各类型 pass；门禁全绿。

## 6. 工具
- Chrome DevTools / Playwright MCP 辅助 React 侧 UI 与状态截图；WhatsApp DOM 采样/替换经 main `executeJavaScript` 注入版本化脚本；真机会话由用户用测试号准备测试聊天。
