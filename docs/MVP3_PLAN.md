# HX Translator — MVP 3 方案（原气泡内 脱敏 + mock 翻译 替换）

> 版本：v1.0 · 日期：2026-06-29 · 阶段：MVP 3
> 配套：`MVP3_DOM_ADAPTER_ARCHITECTURE.md` / `MVP3_BUBBLE_REPLACEMENT_SPEC.md` / `MVP3_REDACTION_SPEC.md` / `MVP3_TEST_PLAN.md` / `MVP3_ROLLBACK_PLAN.md`
> 强约束 skills：platform-dom-adapter（仅识别+本地可逆替换）、privacy-redaction、send-guard、electron-webview-architecture、debugging-and-error-recovery、incremental-implementation

---

## 1. 目标
在 **已登录** WhatsApp Web 主界面，对**测试会话**：
1. 识别消息气泡 + 气泡内部文本容器；
2. 生成 message fingerprint；
3. **只在原气泡内部**重组展示：**脱敏后的原文 / 分隔线 / mock 翻译**；
4. 全程：**幂等、可逆、失败 reject 不强改、无 overlay、无发送、不读正文入日志**。

## 2. 范围（做什么）
- M3.1 登录态只读 DOM 采样（计数 + selector 诊断）。
- M3.2 Bubble Adapter 基础（识别/容器定位/分类/fingerprint/标记/快照/reject），**暂不替换**。
- M3.3 本地脱敏引擎（手机号/邮箱/地址/银行卡/加密地址/助记词）+ 单测。
- M3.4 原气泡内部替换（脱敏原文 + 分隔线 + mock 译文），就地、可逆、幂等。
- M3.5 开关 / 重扫 / 恢复 / 清标记 / 统计。
- M3.6 验收 + 证据。

## 3. 非范围（继续禁止，留后续）
不接 Google 翻译 / 真实 AI；不发送 / 不自动发送 / 不点发送按钮 / 不插入输入框 / 不模拟 Enter；不上传聊天正文 / 不入库 / 不写正文入普通日志；不做后台 DB 同步；不做 Telegram / Instagram；**不用 overlay / 遮罩 / 浮层 / tooltip / popover** 作为主要展示；不修改 WhatsApp 服务器消息 / 不调 WhatsApp API 编辑。

## 4. 关键事实（来自 M2.7 登录态只读诊断）
真机命中：`[data-testid="msg-container"]`、`.copyable-text`、`span.selectable-text`、`.copyable-text span`、`#pane-side`、`footer [contenteditable]`、`[data-testid="conversation-compose-box-input"]`；**未命中**：`div.message-in` / `div.message-out`（旧 class 失效）。
→ 证实：**必须多 selector fallback、以语义/结构特征为主、className 仅兜底**；selector 易变，需诊断 + reject 机制。

## 5. 红线落地映射
| 红线 | 落地 |
|------|------|
| 只在原气泡内替换 | DOM Adapter 定位气泡内部文本容器后就地重组（见 BUBBLE_REPLACEMENT_SPEC） |
| 无 overlay | 不创建 absolute/fixed 浮层、不在气泡外加翻译块；no-overlay 静态扫描 + 运行期断言 |
| 幂等 | `data-hx-processed` + fingerprint 标记，重复执行跳过 |
| 可逆 | 处理前 `storeOriginalBubbleSnapshot()`，关闭即 `restore()` |
| 失败不强改 | selector/结构不符 → `rejectWithReason()` + 诊断，不写 DOM |
| 不读正文入日志 | 日志/诊断只含计数、fingerprint(hash)、reason；正文仅在内存内处理，不落日志/不导出 |
| 无发送 | send-guard 静态扫描（含 MVP2 规则）+ 不实现任何 click/insert/Enter 路径 |
| 保留原生交互 | 只改文本容器子树，保留时间戳/已读/emoji/reaction/图片/引用 节点与事件 |

## 6. 执行顺序
M3.0（本批文档）→ M3.1 采样 → M3.2 Adapter → M3.3 脱敏引擎 → M3.4 替换 → M3.5 开关/恢复 → M3.6 验收。
每子任务自检；遇错三层根因（L1/L2/L3）。

## 7. 交付与提交
- M3.0 文档完成提交：`docs(mvp3): plan bubble adapter and in-place replacement`
- M3.1–M3.6 实现完成提交：`feat(mvp3): implement in-bubble redaction and mock translation`
