# HX Translator — M3.11 方案：Backend Configurable Three-Level DLP Policy Engine

> 版本：v1.0 · 阶段：MVP 3 / M3.11 · 隐私红线（与 M3.7/M3.9/M3.10 同级）
> 强约束 skills：rbac-audit、privacy-redaction、send-guard、security-and-hardening、api-and-interface-design、local-db-sync
> 上一阶段：M3.9 出站替换 + M3.10 最近10条锁定（均为硬编码规则）。本阶段：把拦截条件改为**后台可配置**的三级策略引擎。

---

## 0. 核心目标
DLP 拦截条件不写死在客户端，改为**后台可配置**。Admin 配置关键词/正则/敏感类型/数字规则/等级/动作；客户端拉取启用策略、本地内存缓存、本地评估。三级：
- **LEVEL_1_LOCK_CHAT**（最高危）：锁死会话（禁输入/发送/粘贴/复制敏感/Enter）+ 后台报警 + 需 Manager/Admin 解锁。复用 M3.10 锁定。
- **LEVEL_2_REPLACE_AND_ALERT**（中危）：拦原文 + 替换为占位符 🔒 仅发占位符 + 报警。复用 M3.9 替换。
- **LEVEL_3_ALERT_ONLY**（低危）：不拦不替不锁，仅后台报警/统计。
- 多规则命中：**取最高等级执行**（L1>L2>L3）；报警记录全部 rule_ids；UI 显示最高等级原因；同 conversation+risk_hash+rule_ids 短时去重。

## 1. 红线（report/log/stat 绝不存原文）
只存：rule_id / rule_name / level / 命中类型 / 命中数量 / hash / user_id / role / platform / conversation_hash / message_hash / time / action / reason_code。
禁存：聊天原文 / 手机号 / 邮箱 / 银行卡 / 加密地址 / 助记词 / DOM HTML / 截图 / 联系人姓名。所有 hash 用 HMAC（backend）/ 稳定 hash（client），不可逆。

## 2. 策略引擎（client，纯函数，可注入）
`dlp-policy-engine.ts`：
- 类型：`DlpPolicy { id, name, level, rule_type, enabled, priority, conditions, actions, placeholder, applies_to_roles, applies_to_platforms, scan_direction, recent_window_size }`。
- `rule_type`：`KEYWORD / REGEX / SENSITIVE_TYPE / NUMERIC_SEQUENCE / DIGIT_WORD_SEQUENCE / MIXED_DIGIT_SEQUENCE / RECENT_10_WINDOW / CUSTOM`。
- `evaluateDlpPolicies(input, policies)`：input `{ direction, platform, role, text?, recentMessages?, message_fingerprint_hash?, conversation_fingerprint_hash? }`（text/messages 仅内存）。
  - 逐条 enabled + 角色/平台/方向 scope 匹配的策略：
    - KEYWORD：text 含任一关键词（大小写不敏感）。REGEX：正则 test。SENSITIVE_TYPE：复用 redactText 计数命中指定类型。NUMERIC/DIGIT_WORD/MIXED：复用 detectNumericRisk。RECENT_10_WINDOW：复用 aggregateRecentRisk，digit_unit_count >= 阈值。CUSTOM：关键词∪敏感∪数字。
  - 取最高 level → action 映射；汇总 matched_policy_ids/levels/sensitive_types/counts；risk_hash=hash(policy_ids+types+桶化counts)；placeholder 取最高命中策略（默认 🔒）。
  - 输出 `{ matched, highest_level, action, matched_policy_ids, levels, sensitive_types, counts, risk_hash, reason_code, placeholder }`，**绝无原文**。
- `DEFAULT_DLP_POLICIES`：内置 7 条 seed（见 §6），后台不可用时作 fallback 缓存。

## 3. 三级动作集成
- L1 → 复用 M3.10 `recent-message-dlp` 锁定机制（lock_chat + require_admin_unlock + backend_alert）。
- L2 → 复用 M3.9 `wa-send-guard` 替换发送（replace_with_placeholder + block_send + backend_alert）。
- L3 → alert_only（仅 metadata 报警 + 统计）。
- 引擎产出 action，集成层映射到既有机制（不改 M3.9/M3.10 安全语义）。

## 4. 后台数据模型（Prisma，AES-256-GCM 加密 + HMAC hash）
- `DlpPolicy`：id/tenant_id/name/description/level/rule_type/enabled/priority/conditions_encrypted/action_config_encrypted/placeholder/applies_to_roles/applies_to_platforms/scan_direction/recent_window_size/dedup_window_seconds/created_by/updated_by/created_at/updated_at/deleted_at（软删）。
- `DlpPolicyHit`：id/tenant_id/policy_id/user_id/role/platform/account_env_id/conversation_hash/message_hash/risk_hash/level/action_taken/sensitive_types/hit_counts/metadata_encrypted/dedup_key/created_at。
- `DlpAlert`：id/tenant_id/severity/status/source/user_id/role/platform/conversation_hash/rule_ids/action_taken/metadata_encrypted/acknowledged_by/acknowledged_at/created_at。
- conditions/action_config/metadata 用 `encryptJson`；hash 用 `hashForLookup`。绝不存原文。

## 5. 后台 API（RBAC）
`/dlp/policies`(GET/POST) · `/dlp/policies/:id`(GET/PATCH/DELETE 软删) · `/dlp/policies/:id/enable|disable`(POST) · `/dlp/evaluate`(POST，metadata-in/out) · `/dlp/alerts`(GET/POST) · `/dlp/alerts/:id/ack`(POST) · `/dlp/stats`(GET)。
权限：Admin 全权（增删改启停）；Manager 只读规则+报警（MVP）；Agent 仅收到自己的拦截提示，不可看完整规则、不可关规则、不可解 L1。

## 6. 默认 seed 规则（7 条）
1. L1 RECENT_10_WINDOW「最近10条长数字锁定」digit_unit_count>=9 → lock_chat+backend_alert。
2. L1 SENSITIVE_TYPE「加密地址外泄锁定」CRYPTO_ADDRESS → lock_chat。
3. L1 SENSITIVE_TYPE「银行卡外泄锁定」BANK_CARD → lock_chat。
4. L1 SENSITIVE_TYPE「助记词外泄锁定」MNEMONIC → lock_chat。
5. L2 SENSITIVE_TYPE「手机号替换发送」PHONE → replace_with_placeholder(🔒)。
6. L2 SENSITIVE_TYPE「邮箱替换发送」EMAIL → replace_with_placeholder。
7. L3 KEYWORD「观察关键词报警」[充值,钱包,私下联系] → alert_only。

## 7. 客户端拉取 + 缓存
启动拉 tenant enabled policies → 内存缓存（不存原文）→ backend 不可用用上次缓存或内置 DEFAULT_DLP_POLICIES → 轮询/手动刷新。发送前/新消息/最近10条扫描均调 `evaluateDlpPolicies`。

## 8. 后台页面（不显示原文，只类型/数量/hash/规则名）
DLP 规则管理（增删改启停，Admin）/ DLP 报警（时间/员工/角色/平台/会话hash/等级/命中规则/动作/状态）/ DLP 统计（今日 L1锁定/L2替换/L3报警、按员工/规则/类型、待处理）。

## 9. 红线（继续禁止）
不接真实翻译/AI；无自动发送（L2 占位符发送沿用 M3.9 产品授权例外，唯一负载=占位符）；不上传聊天正文；不存原文/DOM/截图；真机仅测试会话。

## 10. 测试与验收
单测：L1→lock / L2→replace / L3→alert_only / 多规则取最高 / 关键词 / 正则 / 敏感类型 / 最近10窗口 / disabled 不生效 / role-platform scope / 输出无原文 / metadata 无原文 / dedup / seed 存在。
backend：Admin CRUD / Manager 只读 / Agent 拒看 / evaluate / alert metadata-only / stats。
证据 `docs/evidence/mvp3-11-*.json`（JSON-only）+ `docs/MVP3_11_ACCEPTANCE.json`。

## 11. 执行顺序
M3.11.0 文档 → .1 数据模型+migration → .2 policy engine → .3 backend API → .4 seed → .5 client fetch+evaluate → .6 L1 集成 → .7 L2 集成 → .8 L3 集成 → .9 admin UI+stats → .10 tests+acceptance。完成提交 `feat(mvp3): add configurable three-level dlp policy engine` 后**暂停**，不回 M4.6、不进真实翻译。
