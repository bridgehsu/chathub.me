# HX Translator — MVP 4 审计规范

> 强约束：rbac-audit、privacy-redaction。审计 **metadata-only**、加密存储、append-only。

---

## 1. 表 audit_logs（字段）
`id, tenant_id, user_id, role, action_type, resource_type, resource_id_hash, reason_code, metadata_encrypted, ip_hash, user_agent_hash, created_at`。
- **append-only**：无 UPDATE/DELETE API；DB 层不暴露删改；普通用户不可删。
- `resource_id_hash` / `ip_hash` / `user_agent_hash`：HMAC-hash，不存明文。
- `metadata_encrypted`：AES-256-GCM 加密的 metadata（只含允许字段，见 §4）。

## 2. action_type 预置
M4.6 支持认证、用户/权限、敏感查看、MVP3 气泡/可见脱敏、Send Guard、最近消息锁定、三层 DLP、AI metadata-only 事件。

关键集合：
`AUTH_LOGIN, AUTH_LOGIN_FAILED, AUTH_REFRESH, AUTH_LOGOUT, USER_CREATE, USER_UPDATE, USER_DISABLE, PERMISSION_UPDATE, PERMISSION_DENIED, SENSITIVE_VIEW_ATTEMPT, SENSITIVE_VIEW_ALLOWED, SENSITIVE_VIEW_DENIED, BUBBLE_REPLACEMENT_ENABLED, BUBBLE_REPLACEMENT_DISABLED, BUBBLE_REPLACEMENT_RESTORE, BUBBLE_REPLACEMENT_RESCAN, VISIBLE_REDACTION_ENABLED, VISIBLE_REDACTION_DISABLED, VISIBLE_REDACTION_RESTORE, VISIBLE_REDACTION_AUTO_APPLIED, SEND_GUARD_BLOCKED, SEND_GUARD_REPLACED_AND_SENT_PLACEHOLDER, SEND_GUARD_BLOCKED_NO_SEND, SEND_GUARD_POST_SEND_LEAK_DETECTED, SEND_GUARD_COPY_BLOCKED, SEND_GUARD_PASTE_WARNED, RECENT_MESSAGE_DLP_LOCKED, RECENT_MESSAGE_DLP_SPLIT_SEQUENCE_DETECTED, RECENT_MESSAGE_DLP_NUMERIC_WORD_DETECTED, RECENT_MESSAGE_DLP_MIXED_SEQUENCE_DETECTED, RECENT_MESSAGE_DLP_UNLOCK_REQUESTED, RECENT_MESSAGE_DLP_UNLOCKED, DLP_LEVEL_1_CHAT_LOCKED, DLP_LEVEL_2_REPLACED, DLP_LEVEL_3_ALERT_ONLY, DLP_POLICY_CREATED, DLP_POLICY_UPDATED, DLP_POLICY_ENABLED, DLP_POLICY_DISABLED, DLP_ALERT_ACKED, AI_SUGGESTION_GENERATED_METADATA_ONLY, AI_CONTENT_INSERTED_METADATA_ONLY, AI_CONTENT_SENT_METADATA_ONLY`。

## 3. 写入规则
- 每个受控操作返回前先写审计（关键动作先记后返）。
- **权限拒绝也写**（`*_DENIED`，含 reason_code）。
- 高危操作（查看原文/导出/删除/改权限）必须带 reason_code，否则拒绝。
- `POST /audit/events` 自动注入 `user_id/role/tenant_id`（来自 token，不信任客户端传入）。

## 4. metadata 白名单（**仅允许这些字段/类别**）
```
success, reason_code, username_hash, timestamp,
platform, account_env_id,
conversation_fingerprint_hash, conversation_fingerprint_hash_count,
message_fingerprint_hash, message_fingerprint_hash_count, message_fingerprint_hashes,
processed_count, restored_count, rejected_count,
counts, sensitive_counts, sensitive_types,
rule_ids, policy_rule_ids,
action, action_taken, policy_action, severity, level,
risk_hash, dedup_key, locked, digit_unit_count, message_count_involved, recent_window_size,
replacement_payload_type, replacement_payload_hash,
sent_to_platform, sent_payload_safe, original_sent_to_platform,
no_chat_text_logged, no_sensitive_value_logged, no_token_logged, no_password_logged, no_dom_html_logged,
no_full_whatsapp_screenshots, no_send_action_confirmed, no_overlay_detected,
evidence_scope, backend_synced, queued, local_queue_total, drained_now, buffered_event_count,
placeholder_payload, policy_levels, policy_counts,
audit_failure_does_not_disable_dlp, audit_failure_does_not_allow_sensitive_send
```

## 5. 禁止上传/记录（强制）
- ❌ 聊天正文、❌ 联系人姓名、❌ 手机号/邮箱/地址/银行卡/加密地址/助记词**原文**、❌ 截图、❌ DOM HTML、❌ 输入框内容原文。
- 服务端对 `POST /audit/events` 的 metadata **做严格白名单过滤**：非白名单字段拒绝；疑似 PII（正则命中手机号/邮箱/银行卡/加密地址/助记词等）→ 返回 400，并写 `AUDIT_METADATA_REJECTED` metadata-only 审计。
- 普通 debug log 不出现敏感明文。

## 5.1 MVP 3 审计接入边界（M4.9）
MVP 3 本地气泡/可见脱敏/Send Guard/Recent DLP/三层 DLP 操作 → `POST /audit/events`，metadata 仅 §4 白名单（processed/restored/rejected_count、fingerprint hash、counts、sensitive_types、no_chat_text_logged 等）。审计失败只进入本地 metadata-only queue，**不关闭 DLP / Send Guard，也不允许敏感内容发送**。

## 6. 读取规则（GET /audit/logs）
- 按权限过滤：Admin 全局；Manager 本租户；Agent 仅自己。
- 默认只返回 `summary`：`action_type / reason_code / role / created_at / resource_type`（**不解密 metadata**）。
- 解密 metadata 需 `view_raw_pii`/Admin 权限且单独审计（MVP 4 默认不返回明文 metadata）。
- 不可删除/不可篡改。

## 7. 验收
- 各动作可追溯；权限拒绝有审计；reason_code 强制；append-only；metadata 加密；**无聊天正文/PII 原文落库**（测试用合成 metadata + PII 注入被拒）。
