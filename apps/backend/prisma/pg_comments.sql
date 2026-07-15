-- 存量库升级补注释脚本：为已按旧基线（无 COMMENT）建库的 PG 补齐表/字段注释。
-- 生成物：node scripts/gen-table-comments.mjs 生成，勿手改；与基线迁移中的 COMMENT ON 完全一致。
-- 用法：psql "$DATABASE_URL" -f prisma/pg_comments.sql（COMMENT ON 覆盖式，可重复执行）

-- tenants
COMMENT ON TABLE "tenants" IS '租户：多租户体系根实体';
COMMENT ON COLUMN "tenants"."id" IS '主键 cuid';
COMMENT ON COLUMN "tenants"."name" IS '租户名称';
COMMENT ON COLUMN "tenants"."status" IS '状态：active|disabled';
COMMENT ON COLUMN "tenants"."created_at" IS '创建时间';
COMMENT ON COLUMN "tenants"."updated_at" IS '更新时间';

-- users
COMMENT ON TABLE "users" IS '用户：客服/管理员账号（角色 Admin|Manager|Agent）';
COMMENT ON COLUMN "users"."id" IS '主键 cuid';
COMMENT ON COLUMN "users"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "users"."username" IS '用户名（租户内唯一）';
COMMENT ON COLUMN "users"."email_hash" IS '邮箱 HMAC（用于查找）';
COMMENT ON COLUMN "users"."email_encrypted" IS '邮箱密文（AES-256-GCM）';
COMMENT ON COLUMN "users"."password_hash" IS '密码哈希（Argon2id）';
COMMENT ON COLUMN "users"."role" IS '角色：Admin|Manager|Agent';
COMMENT ON COLUMN "users"."status" IS '状态：active|disabled';
COMMENT ON COLUMN "users"."permission_version" IS '权限版本号（变更后旧 token 失效）';
COMMENT ON COLUMN "users"."last_login_at" IS '最近登录时间';
COMMENT ON COLUMN "users"."created_at" IS '创建时间';
COMMENT ON COLUMN "users"."updated_at" IS '更新时间';

-- refresh_tokens
COMMENT ON TABLE "refresh_tokens" IS '刷新令牌：refresh token 落库（仅存哈希）';
COMMENT ON COLUMN "refresh_tokens"."id" IS '主键 cuid';
COMMENT ON COLUMN "refresh_tokens"."user_id" IS '所属用户';
COMMENT ON COLUMN "refresh_tokens"."token_hash" IS 'refresh token 的 sha256/HMAC';
COMMENT ON COLUMN "refresh_tokens"."expires_at" IS '过期时间';
COMMENT ON COLUMN "refresh_tokens"."revoked_at" IS '吊销时间（null=有效）';
COMMENT ON COLUMN "refresh_tokens"."created_at" IS '创建时间';

-- permissions
COMMENT ON TABLE "permissions" IS '权限：角色-能力开关矩阵（RBAC）';
COMMENT ON COLUMN "permissions"."id" IS '主键 cuid';
COMMENT ON COLUMN "permissions"."role" IS '角色：Admin|Manager|Agent';
COMMENT ON COLUMN "permissions"."capability" IS '能力标识（如 ARCHIVE_READ）';
COMMENT ON COLUMN "permissions"."allowed" IS '是否允许';

-- account_envs
COMMENT ON TABLE "account_envs" IS '账号环境：WhatsApp 等平台的会话账号/环境（含代理、指纹等加密元数据）';
COMMENT ON COLUMN "account_envs"."id" IS '主键 cuid';
COMMENT ON COLUMN "account_envs"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "account_envs"."platform" IS '平台：whatsapp 等';
COMMENT ON COLUMN "account_envs"."name" IS '环境名称';
COMMENT ON COLUMN "account_envs"."owner_user_id" IS '归属人（owner）';
COMMENT ON COLUMN "account_envs"."assigned_user_id" IS '当前指派使用人';
COMMENT ON COLUMN "account_envs"."status" IS '状态：active|disabled';
COMMENT ON COLUMN "account_envs"."metadata_encrypted" IS '元数据密文（代理/指纹等，AES-256-GCM）';
COMMENT ON COLUMN "account_envs"."created_at" IS '创建时间';
COMMENT ON COLUMN "account_envs"."updated_at" IS '更新时间';

-- audit_logs
COMMENT ON TABLE "audit_logs" IS '审计日志：全站敏感操作留痕（元数据仅存白名单字段并加密）';
COMMENT ON COLUMN "audit_logs"."id" IS '主键 cuid';
COMMENT ON COLUMN "audit_logs"."tenant_id" IS '所属租户（系统级操作可为 null）';
COMMENT ON COLUMN "audit_logs"."user_id" IS '操作人（系统操作可为 null）';
COMMENT ON COLUMN "audit_logs"."role" IS '操作人当时角色';
COMMENT ON COLUMN "audit_logs"."action_type" IS '操作类型（如 LOGIN、USER_CREATE）';
COMMENT ON COLUMN "audit_logs"."resource_type" IS '资源类型';
COMMENT ON COLUMN "audit_logs"."resource_id_hash" IS '资源 id 的 HMAC';
COMMENT ON COLUMN "audit_logs"."reason_code" IS '原因码';
COMMENT ON COLUMN "audit_logs"."metadata_encrypted" IS '元数据密文（仅白名单字段，AES-256-GCM）';
COMMENT ON COLUMN "audit_logs"."ip_hash" IS '来源 IP 的 HMAC';
COMMENT ON COLUMN "audit_logs"."user_agent_hash" IS 'User-Agent 的 HMAC';
COMMENT ON COLUMN "audit_logs"."created_at" IS '记录时间';

-- system_settings
COMMENT ON TABLE "system_settings" IS '系统设置：租户级 KV 配置（值加密存储）';
COMMENT ON COLUMN "system_settings"."id" IS '主键 cuid';
COMMENT ON COLUMN "system_settings"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "system_settings"."key" IS '配置键（租户内唯一）';
COMMENT ON COLUMN "system_settings"."value_encrypted" IS '配置值密文（AES-256-GCM）';
COMMENT ON COLUMN "system_settings"."updated_by" IS '最后修改人 userId';
COMMENT ON COLUMN "system_settings"."updated_at" IS '更新时间';

-- dlp_policies
COMMENT ON TABLE "dlp_policies" IS 'DLP 策略：三级可配置数据防泄漏策略引擎（M3.11） conditions/action_config 存加密 blob；绝不存聊天原文';
COMMENT ON COLUMN "dlp_policies"."id" IS '主键 cuid';
COMMENT ON COLUMN "dlp_policies"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "dlp_policies"."name" IS '策略名称';
COMMENT ON COLUMN "dlp_policies"."description" IS '策略描述';
COMMENT ON COLUMN "dlp_policies"."level" IS '级别：LEVEL_1_LOCK_CHAT|LEVEL_2_REPLACE_AND_ALERT|LEVEL_3_ALERT_ONLY';
COMMENT ON COLUMN "dlp_policies"."rule_type" IS '规则类型（keyword/regex/sensitive_type 等）';
COMMENT ON COLUMN "dlp_policies"."enabled" IS '是否启用';
COMMENT ON COLUMN "dlp_policies"."priority" IS '优先级（大者先匹配）';
COMMENT ON COLUMN "dlp_policies"."conditions_encrypted" IS '匹配条件密文（AES-256-GCM）';
COMMENT ON COLUMN "dlp_policies"."action_config_encrypted" IS '动作配置密文（AES-256-GCM）';
COMMENT ON COLUMN "dlp_policies"."placeholder" IS '替换占位符（LEVEL_2 使用）';
COMMENT ON COLUMN "dlp_policies"."applies_to_roles" IS '生效角色（JSON string[]，null=全部）';
COMMENT ON COLUMN "dlp_policies"."applies_to_platforms" IS '生效平台（JSON string[]，null=全部）';
COMMENT ON COLUMN "dlp_policies"."scan_direction" IS '扫描方向：in|out|all';
COMMENT ON COLUMN "dlp_policies"."recent_window_size" IS '近期消息扫描窗口条数';
COMMENT ON COLUMN "dlp_policies"."dedup_window_seconds" IS '告警去重时间窗（秒）';
COMMENT ON COLUMN "dlp_policies"."created_by" IS '创建人 userId';
COMMENT ON COLUMN "dlp_policies"."updated_by" IS '最后修改人 userId';
COMMENT ON COLUMN "dlp_policies"."deleted_at" IS '软删时间（null=未删）';
COMMENT ON COLUMN "dlp_policies"."created_at" IS '创建时间';
COMMENT ON COLUMN "dlp_policies"."updated_at" IS '更新时间';

-- dlp_policy_hits
COMMENT ON TABLE "dlp_policy_hits" IS 'DLP 策略命中流水：每次命中一行（内容以 HMAC/密文留痕）';
COMMENT ON COLUMN "dlp_policy_hits"."id" IS '主键 cuid';
COMMENT ON COLUMN "dlp_policy_hits"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "dlp_policy_hits"."policy_id" IS '命中的策略 id';
COMMENT ON COLUMN "dlp_policy_hits"."user_id" IS '触发人 userId';
COMMENT ON COLUMN "dlp_policy_hits"."role" IS '触发人角色';
COMMENT ON COLUMN "dlp_policy_hits"."platform" IS '平台';
COMMENT ON COLUMN "dlp_policy_hits"."account_env_id" IS '账号环境 id';
COMMENT ON COLUMN "dlp_policy_hits"."conversation_hash" IS '会话 HMAC';
COMMENT ON COLUMN "dlp_policy_hits"."message_hash" IS '消息 HMAC';
COMMENT ON COLUMN "dlp_policy_hits"."risk_hash" IS '风险内容 HMAC';
COMMENT ON COLUMN "dlp_policy_hits"."level" IS '命中时的策略级别';
COMMENT ON COLUMN "dlp_policy_hits"."action_taken" IS '实际执行动作（lock/replace/alert）';
COMMENT ON COLUMN "dlp_policy_hits"."sensitive_types" IS '命中的敏感类型（JSON string[]）';
COMMENT ON COLUMN "dlp_policy_hits"."hit_counts" IS '各规则命中次数（JSON object）';
COMMENT ON COLUMN "dlp_policy_hits"."metadata_encrypted" IS '详情密文（AES-256-GCM）';
COMMENT ON COLUMN "dlp_policy_hits"."dedup_key" IS '去重键（时间窗内合并）';
COMMENT ON COLUMN "dlp_policy_hits"."created_at" IS '记录时间';

-- dlp_alerts
COMMENT ON TABLE "dlp_alerts" IS 'DLP 告警：策略命中产生的告警工单（可确认关闭）';
COMMENT ON COLUMN "dlp_alerts"."id" IS '主键 cuid';
COMMENT ON COLUMN "dlp_alerts"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "dlp_alerts"."severity" IS '严重程度：low|medium|high|critical';
COMMENT ON COLUMN "dlp_alerts"."status" IS '状态：open|acknowledged|closed';
COMMENT ON COLUMN "dlp_alerts"."source" IS '告警来源（policy_engine 等）';
COMMENT ON COLUMN "dlp_alerts"."user_id" IS '涉及用户 userId';
COMMENT ON COLUMN "dlp_alerts"."role" IS '涉及用户角色';
COMMENT ON COLUMN "dlp_alerts"."platform" IS '平台';
COMMENT ON COLUMN "dlp_alerts"."conversation_hash" IS '会话 HMAC';
COMMENT ON COLUMN "dlp_alerts"."rule_ids" IS '命中规则 id 列表（JSON string[]）';
COMMENT ON COLUMN "dlp_alerts"."action_taken" IS '已执行动作';
COMMENT ON COLUMN "dlp_alerts"."metadata_encrypted" IS '详情密文（AES-256-GCM）';
COMMENT ON COLUMN "dlp_alerts"."dedup_key" IS '去重键';
COMMENT ON COLUMN "dlp_alerts"."acknowledged_by" IS '确认人 userId';
COMMENT ON COLUMN "dlp_alerts"."acknowledged_at" IS '确认时间';
COMMENT ON COLUMN "dlp_alerts"."created_at" IS '创建时间';

-- translation_settings
COMMENT ON TABLE "translation_settings" IS '翻译配置：租户级翻译 Provider 配置（每租户每 provider 一行）';
COMMENT ON COLUMN "translation_settings"."id" IS '主键 cuid';
COMMENT ON COLUMN "translation_settings"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "translation_settings"."provider" IS '翻译服务商（google/deepl 等）';
COMMENT ON COLUMN "translation_settings"."enabled" IS '是否启用';
COMMENT ON COLUMN "translation_settings"."default_source_lang" IS '默认源语言（auto=自动检测）';
COMMENT ON COLUMN "translation_settings"."default_target_lang" IS '默认目标语言';
COMMENT ON COLUMN "translation_settings"."fallback_provider" IS '降级备用 provider';
COMMENT ON COLUMN "translation_settings"."fallback_enabled" IS '是否启用降级';
COMMENT ON COLUMN "translation_settings"."timeout_ms" IS '单次请求超时（毫秒）';
COMMENT ON COLUMN "translation_settings"."retry_limit" IS '重试次数上限';
COMMENT ON COLUMN "translation_settings"."rate_limit_per_minute" IS '每分钟请求数限制';
COMMENT ON COLUMN "translation_settings"."daily_quota_chars" IS '日字符配额';
COMMENT ON COLUMN "translation_settings"."monthly_quota_chars" IS '月字符配额';
COMMENT ON COLUMN "translation_settings"."alert_threshold_percent" IS '配额告警阈值（百分比）';
COMMENT ON COLUMN "translation_settings"."config_encrypted" IS 'provider 密钥等配置密文（AES-256-GCM）';
COMMENT ON COLUMN "translation_settings"."created_by" IS '创建人 userId';
COMMENT ON COLUMN "translation_settings"."updated_by" IS '最后修改人 userId';
COMMENT ON COLUMN "translation_settings"."created_at" IS '创建时间';
COMMENT ON COLUMN "translation_settings"."updated_at" IS '更新时间';

-- translation_usage
COMMENT ON TABLE "translation_usage" IS '翻译用量流水：每次翻译请求一行（用于配额统计与审计，不存原文）';
COMMENT ON COLUMN "translation_usage"."id" IS '主键 cuid';
COMMENT ON COLUMN "translation_usage"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "translation_usage"."user_id" IS '发起人 userId';
COMMENT ON COLUMN "translation_usage"."role" IS '发起人角色';
COMMENT ON COLUMN "translation_usage"."platform" IS '平台';
COMMENT ON COLUMN "translation_usage"."account_env_id" IS '账号环境 id';
COMMENT ON COLUMN "translation_usage"."provider" IS '实际使用的翻译服务商';
COMMENT ON COLUMN "translation_usage"."direction" IS '方向：inbound|outbound';
COMMENT ON COLUMN "translation_usage"."source_lang" IS '源语言';
COMMENT ON COLUMN "translation_usage"."target_lang" IS '目标语言';
COMMENT ON COLUMN "translation_usage"."char_count" IS '消耗字符数';
COMMENT ON COLUMN "translation_usage"."request_count" IS '请求次数';
COMMENT ON COLUMN "translation_usage"."cache_hit" IS '是否命中缓存';
COMMENT ON COLUMN "translation_usage"."safe_payload_confirmed" IS '是否已确认载荷安全（DLP 过检）';
COMMENT ON COLUMN "translation_usage"."status" IS '结果：success|failed|fallback 等';
COMMENT ON COLUMN "translation_usage"."trace_id_hash" IS '链路 trace id 的 HMAC';
COMMENT ON COLUMN "translation_usage"."message_fingerprint_hash" IS '消息指纹 HMAC';
COMMENT ON COLUMN "translation_usage"."conversation_fingerprint_hash" IS '会话指纹 HMAC';
COMMENT ON COLUMN "translation_usage"."created_at" IS '记录时间';

-- translation_quota_alerts
COMMENT ON TABLE "translation_quota_alerts" IS '翻译配额告警：用量达到阈值时生成（可确认）';
COMMENT ON COLUMN "translation_quota_alerts"."id" IS '主键 cuid';
COMMENT ON COLUMN "translation_quota_alerts"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "translation_quota_alerts"."provider" IS '翻译服务商';
COMMENT ON COLUMN "translation_quota_alerts"."quota_type" IS '配额类型：daily|monthly';
COMMENT ON COLUMN "translation_quota_alerts"."threshold_percent" IS '触发阈值（百分比）';
COMMENT ON COLUMN "translation_quota_alerts"."used_chars" IS '已用字符数';
COMMENT ON COLUMN "translation_quota_alerts"."quota_chars" IS '配额字符总数';
COMMENT ON COLUMN "translation_quota_alerts"."status" IS '状态：open|acknowledged';
COMMENT ON COLUMN "translation_quota_alerts"."created_at" IS '创建时间';
COMMENT ON COLUMN "translation_quota_alerts"."acknowledged_by" IS '确认人 userId';
COMMENT ON COLUMN "translation_quota_alerts"."acknowledged_at" IS '确认时间';

-- translation_glossary_terms
COMMENT ON TABLE "translation_glossary_terms" IS '术语表：翻译术语映射（MVP5.6；词条加密存储，GET 不返回明文）';
COMMENT ON COLUMN "translation_glossary_terms"."id" IS '主键 cuid';
COMMENT ON COLUMN "translation_glossary_terms"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "translation_glossary_terms"."source_term_hash" IS '源词条 HMAC（用于查找）';
COMMENT ON COLUMN "translation_glossary_terms"."source_term_encrypted" IS '源词条密文（AES-256-GCM）';
COMMENT ON COLUMN "translation_glossary_terms"."target_term_encrypted" IS '目标词条密文（AES-256-GCM）';
COMMENT ON COLUMN "translation_glossary_terms"."source_lang" IS '源语言';
COMMENT ON COLUMN "translation_glossary_terms"."target_lang" IS '目标语言';
COMMENT ON COLUMN "translation_glossary_terms"."category" IS '分类（general/brand 等）';
COMMENT ON COLUMN "translation_glossary_terms"."priority" IS '优先级（大者先应用）';
COMMENT ON COLUMN "translation_glossary_terms"."enabled" IS '是否启用';
COMMENT ON COLUMN "translation_glossary_terms"."created_by" IS '创建人 userId';
COMMENT ON COLUMN "translation_glossary_terms"."updated_by" IS '最后修改人 userId';
COMMENT ON COLUMN "translation_glossary_terms"."created_at" IS '创建时间';
COMMENT ON COLUMN "translation_glossary_terms"."updated_at" IS '更新时间';

-- translation_protected_terms
COMMENT ON TABLE "translation_protected_terms" IS '保护词：翻译时保持原样不译的词条（品牌名等；加密存储）';
COMMENT ON COLUMN "translation_protected_terms"."id" IS '主键 cuid';
COMMENT ON COLUMN "translation_protected_terms"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "translation_protected_terms"."term_hash" IS '词条 HMAC（用于查找）';
COMMENT ON COLUMN "translation_protected_terms"."term_encrypted" IS '词条密文（AES-256-GCM）';
COMMENT ON COLUMN "translation_protected_terms"."match_type" IS '匹配方式：exact|contains|regex';
COMMENT ON COLUMN "translation_protected_terms"."category" IS '分类（brand 等）';
COMMENT ON COLUMN "translation_protected_terms"."enabled" IS '是否启用';
COMMENT ON COLUMN "translation_protected_terms"."created_by" IS '创建人 userId';
COMMENT ON COLUMN "translation_protected_terms"."updated_by" IS '最后修改人 userId';
COMMENT ON COLUMN "translation_protected_terms"."created_at" IS '创建时间';
COMMENT ON COLUMN "translation_protected_terms"."updated_at" IS '更新时间';

-- translation_blocked_terms
COMMENT ON TABLE "translation_blocked_terms" IS '黑名单词：翻译前拦截/告警的违禁词条（加密存储）';
COMMENT ON COLUMN "translation_blocked_terms"."id" IS '主键 cuid';
COMMENT ON COLUMN "translation_blocked_terms"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "translation_blocked_terms"."term_hash" IS '词条 HMAC（用于查找）';
COMMENT ON COLUMN "translation_blocked_terms"."term_encrypted" IS '词条密文（AES-256-GCM）';
COMMENT ON COLUMN "translation_blocked_terms"."match_type" IS '匹配方式：exact|contains|regex';
COMMENT ON COLUMN "translation_blocked_terms"."severity" IS '严重程度：low|medium|high';
COMMENT ON COLUMN "translation_blocked_terms"."enabled" IS '是否启用';
COMMENT ON COLUMN "translation_blocked_terms"."created_by" IS '创建人 userId';
COMMENT ON COLUMN "translation_blocked_terms"."updated_by" IS '最后修改人 userId';
COMMENT ON COLUMN "translation_blocked_terms"."created_at" IS '创建时间';
COMMENT ON COLUMN "translation_blocked_terms"."updated_at" IS '更新时间';

-- translation_quality_events
COMMENT ON TABLE "translation_quality_events" IS '翻译质量事件：质量评分与异常标记流水（不存原文）';
COMMENT ON COLUMN "translation_quality_events"."id" IS '主键 cuid';
COMMENT ON COLUMN "translation_quality_events"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "translation_quality_events"."user_id" IS '相关用户 userId';
COMMENT ON COLUMN "translation_quality_events"."provider" IS '翻译服务商';
COMMENT ON COLUMN "translation_quality_events"."direction" IS '方向：inbound|outbound';
COMMENT ON COLUMN "translation_quality_events"."source_lang" IS '源语言';
COMMENT ON COLUMN "translation_quality_events"."target_lang" IS '目标语言';
COMMENT ON COLUMN "translation_quality_events"."message_fingerprint_hash" IS '消息指纹 HMAC';
COMMENT ON COLUMN "translation_quality_events"."conversation_fingerprint_hash" IS '会话指纹 HMAC';
COMMENT ON COLUMN "translation_quality_events"."score" IS '质量评分（0-100）';
COMMENT ON COLUMN "translation_quality_events"."quality_flags" IS '质量问题标记（JSON string[]）';
COMMENT ON COLUMN "translation_quality_events"."metadata_encrypted" IS '详情密文（AES-256-GCM）';
COMMENT ON COLUMN "translation_quality_events"."created_at" IS '记录时间';

-- im_conversations
COMMENT ON TABLE "im_conversations" IS '内部 IM 会话（#7/MVP15 自建员工即时通讯，与 WhatsApp/Telegram 无关；消息明文存）';
COMMENT ON COLUMN "im_conversations"."id" IS '主键 cuid';
COMMENT ON COLUMN "im_conversations"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "im_conversations"."type" IS '类型：direct（1:1）|group（群频道）';
COMMENT ON COLUMN "im_conversations"."title" IS '群名（明文，仅 group）';
COMMENT ON COLUMN "im_conversations"."pair_key" IS 'direct 去重键 HMAC(sorted(userA,userB))；group 为 null';
COMMENT ON COLUMN "im_conversations"."created_by" IS '建会话人 userId';
COMMENT ON COLUMN "im_conversations"."status" IS '状态：active|dissolved';
COMMENT ON COLUMN "im_conversations"."last_msg_at" IS '最近一条消息时间（列表排序用）';
COMMENT ON COLUMN "im_conversations"."created_at" IS '创建时间';
COMMENT ON COLUMN "im_conversations"."updated_at" IS '更新时间';

-- im_memberships
COMMENT ON TABLE "im_memberships" IS 'IM 会话成员：会话内角色、已读位置与免打扰状态';
COMMENT ON COLUMN "im_memberships"."id" IS '主键 cuid';
COMMENT ON COLUMN "im_memberships"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "im_memberships"."conversation_id" IS '所属会话';
COMMENT ON COLUMN "im_memberships"."user_id" IS '成员 userId';
COMMENT ON COLUMN "im_memberships"."role" IS '会话内角色：owner|admin|member';
COMMENT ON COLUMN "im_memberships"."last_read_message_id" IS '已读到的消息 id（计算未读数）';
COMMENT ON COLUMN "im_memberships"."muted" IS '免打扰';
COMMENT ON COLUMN "im_memberships"."joined_at" IS '加入时间';
COMMENT ON COLUMN "im_memberships"."left_at" IS '退出/被移除时间（软退，留痕）';

-- im_messages
COMMENT ON TABLE "im_messages" IS 'IM 消息：明文存储（支持全文检索）；编辑/删除均软操作留痕';
COMMENT ON COLUMN "im_messages"."id" IS '主键 cuid';
COMMENT ON COLUMN "im_messages"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "im_messages"."conversation_id" IS '所属会话';
COMMENT ON COLUMN "im_messages"."sender_id" IS '发送人 userId';
COMMENT ON COLUMN "im_messages"."client_msg_id" IS '客户端幂等 id（重发去重）';
COMMENT ON COLUMN "im_messages"."type" IS '类型：text|image|file|system';
COMMENT ON COLUMN "im_messages"."body" IS '正文（明文）';
COMMENT ON COLUMN "im_messages"."edited_body" IS '最新编辑内容（明文）';
COMMENT ON COLUMN "im_messages"."edited" IS '是否被编辑过';
COMMENT ON COLUMN "im_messages"."deleted" IS '撤回/删除（软删，正文保留留痕）';
COMMENT ON COLUMN "im_messages"."created_at" IS '发送时间';
COMMENT ON COLUMN "im_messages"."edited_at" IS '最后编辑时间';
COMMENT ON COLUMN "im_messages"."deleted_at" IS '删除时间';

-- im_message_revisions
COMMENT ON TABLE "im_message_revisions" IS 'IM 消息修订快照：编辑/删除每次操作一行，明文，永不改写/删除';
COMMENT ON COLUMN "im_message_revisions"."id" IS '主键 cuid';
COMMENT ON COLUMN "im_message_revisions"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "im_message_revisions"."message_id" IS '所属消息 im_messages.id';
COMMENT ON COLUMN "im_message_revisions"."revision" IS '修订号：0=create，1,2…=edit/delete';
COMMENT ON COLUMN "im_message_revisions"."op" IS '操作：create|edit|delete';
COMMENT ON COLUMN "im_message_revisions"."body" IS '该时间点内容快照（明文）';
COMMENT ON COLUMN "im_message_revisions"."occurred_at" IS '操作发生时间';
COMMENT ON COLUMN "im_message_revisions"."created_at" IS '记录时间';

-- user_presence
COMMENT ON TABLE "user_presence" IS '用户在线态：WS 连接维护；也供顺序分配 skip_offline 使用';
COMMENT ON COLUMN "user_presence"."user_id" IS '用户 userId（主键）';
COMMENT ON COLUMN "user_presence"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "user_presence"."status" IS '在线态：online|offline';
COMMENT ON COLUMN "user_presence"."last_seen_at" IS '最近活跃时间';

-- customers
COMMENT ON TABLE "customers" IS '客户：跨平台联系人（#5 顺序分配·来源追踪 MVP10） 号/链接敏感 → HMAC 去重 + AES 加密原文；列表脱敏，SENSITIVE_VIEW 可见原文';
COMMENT ON COLUMN "customers"."id" IS '主键 cuid';
COMMENT ON COLUMN "customers"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "customers"."platform" IS '平台：whatsapp|telegram|instagram|other';
COMMENT ON COLUMN "customers"."source" IS '来源平台/渠道标识';
COMMENT ON COLUMN "customers"."external_ref_hash" IS '号/链接 HMAC（去重键）';
COMMENT ON COLUMN "customers"."external_ref_enc" IS '原始号/链接密文（AES-256-GCM）';
COMMENT ON COLUMN "customers"."display_name_enc" IS '显示名密文（AES-256-GCM）';
COMMENT ON COLUMN "customers"."origin_link_ref" IS '来自哪个客服的好友添加链接';
COMMENT ON COLUMN "customers"."env_id" IS '接收该客户的会话环境（分配范围来源）';
COMMENT ON COLUMN "customers"."assigned_user_id" IS '顺序分配到的客服 userId';
COMMENT ON COLUMN "customers"."assigned_at" IS '分配时间';
COMMENT ON COLUMN "customers"."status" IS '状态：active|closed';
COMMENT ON COLUMN "customers"."first_seen_at" IS '首次出现时间';
COMMENT ON COLUMN "customers"."created_at" IS '创建时间';

-- assignment_state
COMMENT ON TABLE "assignment_state" IS '顺序分配游标：每个分配范围一行（scope_key = env:<id> / team:<id>，per_platform 再拼 :pf:<platform>）';
COMMENT ON COLUMN "assignment_state"."tenant_id" IS '所属租户（联合主键）';
COMMENT ON COLUMN "assignment_state"."scope_key" IS '分配范围键（联合主键）';
COMMENT ON COLUMN "assignment_state"."cursor" IS '轮询游标位置';
COMMENT ON COLUMN "assignment_state"."updated_at" IS '更新时间';

-- app_releases
COMMENT ON TABLE "app_releases" IS '客户端版本发布（#8 版本发布·强制更新 MVP11/18） 全局分发（tenant_id=null 供免鉴权 /updates/check）；平台+通道+版本 唯一';
COMMENT ON COLUMN "app_releases"."id" IS '主键 cuid';
COMMENT ON COLUMN "app_releases"."tenant_id" IS '所属租户（null=全局分发）';
COMMENT ON COLUMN "app_releases"."platform" IS '平台：mac|win';
COMMENT ON COLUMN "app_releases"."version" IS '版本号（semver x.y.z）';
COMMENT ON COLUMN "app_releases"."channel" IS '发布通道：stable 等';
COMMENT ON COLUMN "app_releases"."download_url" IS '安装包下载地址';
COMMENT ON COLUMN "app_releases"."file_size" IS '安装包大小（字节）';
COMMENT ON COLUMN "app_releases"."sha256" IS '安装包 sha256 校验和';
COMMENT ON COLUMN "app_releases"."mandatory" IS '是否强制更新';
COMMENT ON COLUMN "app_releases"."min_supported_version" IS '最低受支持版本（低于此版一律强制）';
COMMENT ON COLUMN "app_releases"."release_notes" IS '版本说明';
COMMENT ON COLUMN "app_releases"."status" IS '状态：draft|published|rolled_back';
COMMENT ON COLUMN "app_releases"."published_by" IS '发布人 userId';
COMMENT ON COLUMN "app_releases"."published_at" IS '发布时间';

-- archived_messages
COMMENT ON TABLE "archived_messages" IS '聊天记录归档（#2 客户留痕 MVP7） 正文/编辑内容/账户原文字段级加密；账户与会话另存 HMAC 供索引；按 (tenant, fingerprint) 幂等 operator_user_id = 当前操作客服，后端从 token 写入，不接受入参';
COMMENT ON COLUMN "archived_messages"."id" IS '主键 cuid';
COMMENT ON COLUMN "archived_messages"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "archived_messages"."operator_user_id" IS '操作客服 userId（从 token 写入）';
COMMENT ON COLUMN "archived_messages"."env_id" IS '账号环境 id';
COMMENT ON COLUMN "archived_messages"."platform" IS '平台';
COMMENT ON COLUMN "archived_messages"."chat_type" IS '会话类型：group|direct';
COMMENT ON COLUMN "archived_messages"."conversation_ref" IS '会话引用 HMAC(内部会话 id)';
COMMENT ON COLUMN "archived_messages"."group_name_enc" IS '群名密文（AES-256-GCM）';
COMMENT ON COLUMN "archived_messages"."direction" IS '方向：in|out';
COMMENT ON COLUMN "archived_messages"."type" IS '消息类型：text|image|video|file|voice|emoji|sticker|system';
COMMENT ON COLUMN "archived_messages"."self_account_hash" IS '己方账号 HMAC';
COMMENT ON COLUMN "archived_messages"."self_account_enc" IS '己方账号密文';
COMMENT ON COLUMN "archived_messages"."self_name_enc" IS '己方昵称密文';
COMMENT ON COLUMN "archived_messages"."peer_account_hash" IS '对方账号 HMAC';
COMMENT ON COLUMN "archived_messages"."peer_account_enc" IS '对方账号密文';
COMMENT ON COLUMN "archived_messages"."peer_name_enc" IS '对方昵称密文';
COMMENT ON COLUMN "archived_messages"."body_enc" IS '首版正文密文（AES-256-GCM）';
COMMENT ON COLUMN "archived_messages"."edited_body_enc" IS '最新编辑内容密文（AES-256-GCM）';
COMMENT ON COLUMN "archived_messages"."edited" IS '是否被编辑过';
COMMENT ON COLUMN "archived_messages"."edit_count" IS '编辑次数';
COMMENT ON COLUMN "archived_messages"."deleted" IS '是否被撤回/删除（软删）';
COMMENT ON COLUMN "archived_messages"."fingerprint" IS '幂等指纹（客户端生成）';
COMMENT ON COLUMN "archived_messages"."sent_at" IS '消息发送时间（平台侧）';
COMMENT ON COLUMN "archived_messages"."edited_at" IS '最后编辑时间';
COMMENT ON COLUMN "archived_messages"."deleted_at" IS '删除时间';
COMMENT ON COLUMN "archived_messages"."captured_at" IS '采集入库时间';
COMMENT ON COLUMN "archived_messages"."created_at" IS '创建时间';
COMMENT ON COLUMN "archived_messages"."updated_at" IS '更新时间';

-- archived_message_revisions
COMMENT ON TABLE "archived_message_revisions" IS '归档消息修订历史：每次编辑/删除一行，永不改写/删除（留痕）';
COMMENT ON COLUMN "archived_message_revisions"."id" IS '主键 cuid';
COMMENT ON COLUMN "archived_message_revisions"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "archived_message_revisions"."message_id" IS '所属消息 archived_messages.id';
COMMENT ON COLUMN "archived_message_revisions"."revision" IS '修订号：0=create，1,2…=edit/delete';
COMMENT ON COLUMN "archived_message_revisions"."op" IS '操作：create|edit|delete';
COMMENT ON COLUMN "archived_message_revisions"."operator_user_id" IS '操作客服 userId';
COMMENT ON COLUMN "archived_message_revisions"."body_enc" IS '该时间点内容快照密文（AES-256-GCM）';
COMMENT ON COLUMN "archived_message_revisions"."occurred_at" IS '操作发生时间';
COMMENT ON COLUMN "archived_message_revisions"."captured_at" IS '采集入库时间';

-- archived_groups
COMMENT ON TABLE "archived_groups" IS '群聊归档（#4 群创建/解散留痕 MVP9）：群 id/创建人敏感 → HMAC + 加密';
COMMENT ON COLUMN "archived_groups"."id" IS '主键 cuid';
COMMENT ON COLUMN "archived_groups"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "archived_groups"."operator_user_id" IS '操作客服 userId（从 token 写入）';
COMMENT ON COLUMN "archived_groups"."env_id" IS '账号环境 id';
COMMENT ON COLUMN "archived_groups"."platform" IS '平台';
COMMENT ON COLUMN "archived_groups"."group_ref" IS '群引用 HMAC(群 id)，幂等键';
COMMENT ON COLUMN "archived_groups"."group_id_enc" IS '群 id 密文（AES-256-GCM）';
COMMENT ON COLUMN "archived_groups"."title_enc" IS '群标题密文（AES-256-GCM）';
COMMENT ON COLUMN "archived_groups"."creator_hash" IS '创建人账号 HMAC';
COMMENT ON COLUMN "archived_groups"."creator_enc" IS '创建人账号密文';
COMMENT ON COLUMN "archived_groups"."creator_name_enc" IS '创建人昵称密文';
COMMENT ON COLUMN "archived_groups"."member_count" IS '群成员数';
COMMENT ON COLUMN "archived_groups"."status" IS '状态：active|dissolved';
COMMENT ON COLUMN "archived_groups"."created_at_src" IS '群创建时间（平台侧）';
COMMENT ON COLUMN "archived_groups"."updated_at_src" IS '群更新时间（平台侧）';
COMMENT ON COLUMN "archived_groups"."dissolved_at" IS '解散时间';
COMMENT ON COLUMN "archived_groups"."captured_at" IS '采集入库时间';
COMMENT ON COLUMN "archived_groups"."created_at" IS '创建时间';
COMMENT ON COLUMN "archived_groups"."updated_at" IS '更新时间';

-- archived_group_events
COMMENT ON TABLE "archived_group_events" IS '群生命周期事件流水：建群/改标题/人数变化/解散各一行（全量留痕与人数趋势）';
COMMENT ON COLUMN "archived_group_events"."id" IS '主键 cuid';
COMMENT ON COLUMN "archived_group_events"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "archived_group_events"."group_id" IS '归属 archived_groups.id';
COMMENT ON COLUMN "archived_group_events"."event" IS '事件：created|title_changed|member_count_changed|updated|dissolved';
COMMENT ON COLUMN "archived_group_events"."operator_user_id" IS '操作客服 userId';
COMMENT ON COLUMN "archived_group_events"."title_enc" IS '事件时群标题密文';
COMMENT ON COLUMN "archived_group_events"."member_count" IS '事件时群成员数';
COMMENT ON COLUMN "archived_group_events"."actor_hash" IS '平台侧触发者 HMAC（与 operator 区分）';
COMMENT ON COLUMN "archived_group_events"."occurred_at" IS '事件发生时间';
COMMENT ON COLUMN "archived_group_events"."captured_at" IS '采集入库时间';

-- devices
COMMENT ON TABLE "devices" IS '客服设备（#3 管理员接管 MVP8）：设备经管理员扫码绑定';
COMMENT ON COLUMN "devices"."id" IS '主键 cuid';
COMMENT ON COLUMN "devices"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "devices"."user_id" IS '归属客服 userId';
COMMENT ON COLUMN "devices"."fingerprint" IS '设备指纹（租户内唯一）';
COMMENT ON COLUMN "devices"."name" IS '设备名称';
COMMENT ON COLUMN "devices"."platform" IS '平台：mac|win';
COMMENT ON COLUMN "devices"."status" IS '状态：bound|revoked';
COMMENT ON COLUMN "devices"."bound_by_user_id" IS '扫码绑定的管理员 userId';
COMMENT ON COLUMN "devices"."bound_at" IS '绑定时间';
COMMENT ON COLUMN "devices"."last_seen_at" IS '最近活跃时间';
COMMENT ON COLUMN "devices"."created_at" IS '创建时间';

-- device_binding_tokens
COMMENT ON TABLE "device_binding_tokens" IS '设备绑定令牌：客服端生成的短时令牌（二维码载荷），管理员扫码后消费';
COMMENT ON COLUMN "device_binding_tokens"."token" IS '令牌（主键）';
COMMENT ON COLUMN "device_binding_tokens"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "device_binding_tokens"."user_id" IS '出示二维码的客服 userId';
COMMENT ON COLUMN "device_binding_tokens"."fingerprint" IS '设备指纹';
COMMENT ON COLUMN "device_binding_tokens"."name" IS '设备名称';
COMMENT ON COLUMN "device_binding_tokens"."platform" IS '平台：mac|win';
COMMENT ON COLUMN "device_binding_tokens"."expires_at" IS '过期时间';
COMMENT ON COLUMN "device_binding_tokens"."consumed_at" IS '消费时间（null=未使用）';
COMMENT ON COLUMN "device_binding_tokens"."created_at" IS '创建时间';

-- takeover_sessions
COMMENT ON TABLE "takeover_sessions" IS '管理员接管会话：管理员置接管标识，客户端据此遮罩（推送走 /realtime takeover.changed）';
COMMENT ON COLUMN "takeover_sessions"."id" IS '主键 cuid';
COMMENT ON COLUMN "takeover_sessions"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "takeover_sessions"."target_user_id" IS '被接管客服 userId';
COMMENT ON COLUMN "takeover_sessions"."by_user_id" IS '发起接管的管理员 userId';
COMMENT ON COLUMN "takeover_sessions"."env_id" IS '账号环境 id（null=全部）';
COMMENT ON COLUMN "takeover_sessions"."status" IS '状态：active|released';
COMMENT ON COLUMN "takeover_sessions"."reason_code" IS '接管原因码';
COMMENT ON COLUMN "takeover_sessions"."started_at" IS '接管开始时间';
COMMENT ON COLUMN "takeover_sessions"."released_at" IS '释放时间';

-- tts_api_keys
COMMENT ON TABLE "tts_api_keys" IS 'TTS API Key：文字转语音服务商密钥（ElevenLabs 等；密钥加密存储）';
COMMENT ON COLUMN "tts_api_keys"."id" IS '主键 cuid';
COMMENT ON COLUMN "tts_api_keys"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "tts_api_keys"."provider" IS '服务商';
COMMENT ON COLUMN "tts_api_keys"."name" IS 'Key 名称';
COMMENT ON COLUMN "tts_api_keys"."encrypted_api_key" IS 'API Key 密文（AES-256-GCM）';
COMMENT ON COLUMN "tts_api_keys"."masked_api_key" IS '脱敏展示用 Key（如 sk-***abc）';
COMMENT ON COLUMN "tts_api_keys"."enabled" IS '是否启用';
COMMENT ON COLUMN "tts_api_keys"."remark" IS '备注';
COMMENT ON COLUMN "tts_api_keys"."created_by" IS '创建人 userId';
COMMENT ON COLUMN "tts_api_keys"."created_at" IS '创建时间';
COMMENT ON COLUMN "tts_api_keys"."updated_at" IS '更新时间';

-- tts_voice_clones
COMMENT ON TABLE "tts_voice_clones" IS 'TTS 声音克隆：账号级克隆任务与生成的声音';
COMMENT ON COLUMN "tts_voice_clones"."id" IS '主键 cuid';
COMMENT ON COLUMN "tts_voice_clones"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "tts_voice_clones"."account_id" IS '归属账号（客服）id';
COMMENT ON COLUMN "tts_voice_clones"."api_key_id" IS '使用的 API Key';
COMMENT ON COLUMN "tts_voice_clones"."template_id" IS '克隆完成后生成的模板 id（一对一）';
COMMENT ON COLUMN "tts_voice_clones"."voice_name" IS '声音名称';
COMMENT ON COLUMN "tts_voice_clones"."elevenlabs_voice_id" IS 'ElevenLabs 侧 voice id';
COMMENT ON COLUMN "tts_voice_clones"."language" IS '语言：zh|en';
COMMENT ON COLUMN "tts_voice_clones"."status" IS '状态：cloning|ready|failed';
COMMENT ON COLUMN "tts_voice_clones"."error_message" IS '失败原因';
COMMENT ON COLUMN "tts_voice_clones"."sample_count" IS '上传的音频样本数';
COMMENT ON COLUMN "tts_voice_clones"."consent_confirmed" IS '是否已确认声音授权同意';
COMMENT ON COLUMN "tts_voice_clones"."created_at" IS '创建时间';
COMMENT ON COLUMN "tts_voice_clones"."updated_at" IS '更新时间';

-- tts_templates
COMMENT ON TABLE "tts_templates" IS 'TTS 模板：语音合成参数模板（声音、模型、语速等）';
COMMENT ON COLUMN "tts_templates"."id" IS '主键 cuid';
COMMENT ON COLUMN "tts_templates"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "tts_templates"."template_name" IS '模板名称';
COMMENT ON COLUMN "tts_templates"."provider" IS '服务商';
COMMENT ON COLUMN "tts_templates"."api_key_id" IS '使用的 API Key';
COMMENT ON COLUMN "tts_templates"."model_id" IS '服务商模型 id';
COMMENT ON COLUMN "tts_templates"."voice_id" IS '服务商声音 id';
COMMENT ON COLUMN "tts_templates"."voice_name" IS '声音名称';
COMMENT ON COLUMN "tts_templates"."language" IS '语言：zh|en';
COMMENT ON COLUMN "tts_templates"."stability" IS '稳定度（0-1）';
COMMENT ON COLUMN "tts_templates"."similarity_boost" IS '相似度增强（0-1）';
COMMENT ON COLUMN "tts_templates"."style" IS '风格夸张度（0-1）';
COMMENT ON COLUMN "tts_templates"."speed" IS '语速倍率';
COMMENT ON COLUMN "tts_templates"."output_format" IS '输出音频格式';
COMMENT ON COLUMN "tts_templates"."enabled" IS '是否启用';
COMMENT ON COLUMN "tts_templates"."is_voice_clone" IS '是否为克隆声音模板';
COMMENT ON COLUMN "tts_templates"."owner_account_id" IS '克隆模板归属账号（null=公共模板）';
COMMENT ON COLUMN "tts_templates"."remark" IS '备注';
COMMENT ON COLUMN "tts_templates"."created_by" IS '创建人 userId';
COMMENT ON COLUMN "tts_templates"."created_at" IS '创建时间';
COMMENT ON COLUMN "tts_templates"."updated_at" IS '更新时间';

-- tts_template_accounts
COMMENT ON TABLE "tts_template_accounts" IS 'TTS 模板-账号授权：模板对哪些账号可用（多对多）';
COMMENT ON COLUMN "tts_template_accounts"."id" IS '主键 cuid';
COMMENT ON COLUMN "tts_template_accounts"."template_id" IS '模板 id';
COMMENT ON COLUMN "tts_template_accounts"."account_id" IS '授权账号（客服）id';
COMMENT ON COLUMN "tts_template_accounts"."account_role" IS '授权时账号角色';
COMMENT ON COLUMN "tts_template_accounts"."enabled" IS '是否启用';
COMMENT ON COLUMN "tts_template_accounts"."created_at" IS '创建时间';
COMMENT ON COLUMN "tts_template_accounts"."updated_at" IS '更新时间';

-- tts_generate_logs
COMMENT ON TABLE "tts_generate_logs" IS 'TTS 生成日志：每次语音合成一行（文本只存哈希，不存原文）';
COMMENT ON COLUMN "tts_generate_logs"."id" IS '主键 cuid';
COMMENT ON COLUMN "tts_generate_logs"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "tts_generate_logs"."template_id" IS '使用的模板 id';
COMMENT ON COLUMN "tts_generate_logs"."api_key_id" IS '使用的 API Key（Key 删除后置 null）';
COMMENT ON COLUMN "tts_generate_logs"."account_id" IS '发起账号（客服）id';
COMMENT ON COLUMN "tts_generate_logs"."chat_id" IS '关联聊天会话 id';
COMMENT ON COLUMN "tts_generate_logs"."text_hash" IS '合成文本哈希（不存原文）';
COMMENT ON COLUMN "tts_generate_logs"."char_count" IS '文本字符数';
COMMENT ON COLUMN "tts_generate_logs"."language" IS '语言';
COMMENT ON COLUMN "tts_generate_logs"."provider" IS '服务商';
COMMENT ON COLUMN "tts_generate_logs"."voice_id" IS '声音 id';
COMMENT ON COLUMN "tts_generate_logs"."model_id" IS '模型 id';
COMMENT ON COLUMN "tts_generate_logs"."audio_url" IS '生成音频地址';
COMMENT ON COLUMN "tts_generate_logs"."duration" IS '音频时长（秒）';
COMMENT ON COLUMN "tts_generate_logs"."file_size" IS '音频文件大小（字节）';
COMMENT ON COLUMN "tts_generate_logs"."status" IS '状态：success|failed|sent|attach_only';
COMMENT ON COLUMN "tts_generate_logs"."error_message" IS '失败原因';
COMMENT ON COLUMN "tts_generate_logs"."created_at" IS '生成时间';
