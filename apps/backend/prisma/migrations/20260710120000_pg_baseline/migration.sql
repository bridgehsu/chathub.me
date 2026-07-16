-- ============================================================================
-- HX Translator PostgreSQL 基线迁移（squash 自历史迁移，2026-07-10）
-- 约定：
--   * 主键 id 均为 cuid 字符串；时间列为 TIMESTAMP(3)
--   * *_enc / *_encrypted 列存 AES-256-GCM 加密 blob，绝不存明文
--   * *_hash 列存 HMAC/sha256 摘要，仅用于查找/去重
--   * 角色、状态等枚举以 TEXT 存储，取值见各字段注释
--   * 各表下方的 COMMENT ON 语句由 scripts/gen-table-comments.mjs 从行内注释生成，
--     勿手改；修改行内注释后重跑该脚本同步
-- ============================================================================

-- CreateTable
-- 租户：多租户体系根实体
CREATE TABLE "tenants" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "name" TEXT NOT NULL,                                        -- 租户名称
    "status" TEXT NOT NULL DEFAULT 'active',                     -- 状态：active|disabled
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "tenants" IS '租户：多租户体系根实体';
COMMENT ON COLUMN "tenants"."id" IS '主键 cuid';
COMMENT ON COLUMN "tenants"."name" IS '租户名称';
COMMENT ON COLUMN "tenants"."status" IS '状态：active|disabled';
COMMENT ON COLUMN "tenants"."created_at" IS '创建时间';
COMMENT ON COLUMN "tenants"."updated_at" IS '更新时间';

-- CreateTable
-- 用户：客服/管理员账号（角色 Admin|Manager|Agent）
CREATE TABLE "users" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "username" TEXT NOT NULL,                                    -- 用户名（租户内唯一）
    "email_hash" TEXT,                                           -- 邮箱 HMAC（用于查找）
    "email_encrypted" TEXT,                                      -- 邮箱密文（AES-256-GCM）
    "password_hash" TEXT NOT NULL,                               -- 密码哈希（Argon2id）
    "role" TEXT NOT NULL DEFAULT 'Agent',                        -- 角色：Admin|Manager|Agent
    "status" TEXT NOT NULL DEFAULT 'active',                     -- 状态：active|disabled
    "permission_version" INTEGER NOT NULL DEFAULT 1,             -- 权限版本号（变更后旧 token 失效）
    "last_login_at" TIMESTAMP(3),                                -- 最近登录时间
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 刷新令牌：refresh token 落库（仅存哈希）
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "user_id" TEXT NOT NULL,                                     -- 所属用户
    "token_hash" TEXT NOT NULL,                                  -- refresh token 的 sha256/HMAC
    "expires_at" TIMESTAMP(3) NOT NULL,                          -- 过期时间
    "revoked_at" TIMESTAMP(3),                                   -- 吊销时间（null=有效）
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "refresh_tokens" IS '刷新令牌：refresh token 落库（仅存哈希）';
COMMENT ON COLUMN "refresh_tokens"."id" IS '主键 cuid';
COMMENT ON COLUMN "refresh_tokens"."user_id" IS '所属用户';
COMMENT ON COLUMN "refresh_tokens"."token_hash" IS 'refresh token 的 sha256/HMAC';
COMMENT ON COLUMN "refresh_tokens"."expires_at" IS '过期时间';
COMMENT ON COLUMN "refresh_tokens"."revoked_at" IS '吊销时间（null=有效）';
COMMENT ON COLUMN "refresh_tokens"."created_at" IS '创建时间';

-- CreateTable
-- 权限：角色-能力开关矩阵（RBAC）
CREATE TABLE "permissions" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "role" TEXT NOT NULL,                                        -- 角色：Admin|Manager|Agent
    "capability" TEXT NOT NULL,                                  -- 能力标识（如 ARCHIVE_READ）
    "allowed" BOOLEAN NOT NULL DEFAULT false,                    -- 是否允许

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "permissions" IS '权限：角色-能力开关矩阵（RBAC）';
COMMENT ON COLUMN "permissions"."id" IS '主键 cuid';
COMMENT ON COLUMN "permissions"."role" IS '角色：Admin|Manager|Agent';
COMMENT ON COLUMN "permissions"."capability" IS '能力标识（如 ARCHIVE_READ）';
COMMENT ON COLUMN "permissions"."allowed" IS '是否允许';

-- CreateTable
-- 账号环境：WhatsApp 等平台的会话账号/环境（含代理、指纹等加密元数据）
CREATE TABLE "account_envs" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "platform" TEXT NOT NULL DEFAULT 'whatsapp',                 -- 平台：whatsapp 等
    "name" TEXT NOT NULL,                                        -- 环境名称
    "owner_user_id" TEXT,                                        -- 归属人（owner）
    "assigned_user_id" TEXT,                                     -- 当前指派使用人
    "status" TEXT NOT NULL DEFAULT 'active',                     -- 状态：active|disabled
    "metadata_encrypted" TEXT,                                   -- 元数据密文（代理/指纹等，AES-256-GCM）
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "account_envs_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 审计日志：全站敏感操作留痕（元数据仅存白名单字段并加密）
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT,                                            -- 所属租户（系统级操作可为 null）
    "user_id" TEXT,                                              -- 操作人（系统操作可为 null）
    "role" TEXT,                                                 -- 操作人当时角色
    "action_type" TEXT NOT NULL,                                 -- 操作类型（如 LOGIN、USER_CREATE）
    "resource_type" TEXT,                                        -- 资源类型
    "resource_id_hash" TEXT,                                     -- 资源 id 的 HMAC
    "reason_code" TEXT,                                          -- 原因码
    "metadata_encrypted" TEXT,                                   -- 元数据密文（仅白名单字段，AES-256-GCM）
    "ip_hash" TEXT,                                              -- 来源 IP 的 HMAC
    "user_agent_hash" TEXT,                                      -- User-Agent 的 HMAC
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 记录时间

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 系统设置：租户级 KV 配置（值加密存储）
CREATE TABLE "system_settings" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "key" TEXT NOT NULL,                                         -- 配置键（租户内唯一）
    "value_encrypted" TEXT NOT NULL,                             -- 配置值密文（AES-256-GCM）
    "updated_by" TEXT,                                           -- 最后修改人 userId
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "system_settings" IS '系统设置：租户级 KV 配置（值加密存储）';
COMMENT ON COLUMN "system_settings"."id" IS '主键 cuid';
COMMENT ON COLUMN "system_settings"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "system_settings"."key" IS '配置键（租户内唯一）';
COMMENT ON COLUMN "system_settings"."value_encrypted" IS '配置值密文（AES-256-GCM）';
COMMENT ON COLUMN "system_settings"."updated_by" IS '最后修改人 userId';
COMMENT ON COLUMN "system_settings"."updated_at" IS '更新时间';

-- CreateTable
-- DLP 策略：三级可配置数据防泄漏策略引擎（M3.11）
-- conditions/action_config 存加密 blob；绝不存聊天原文
CREATE TABLE "dlp_policies" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "name" TEXT NOT NULL,                                        -- 策略名称
    "description" TEXT,                                          -- 策略描述
    "level" TEXT NOT NULL,                                       -- 级别：LEVEL_1_LOCK_CHAT|LEVEL_2_REPLACE_AND_ALERT|LEVEL_3_ALERT_ONLY
    "rule_type" TEXT NOT NULL,                                   -- 规则类型（keyword/regex/sensitive_type 等）
    "enabled" BOOLEAN NOT NULL DEFAULT true,                     -- 是否启用
    "priority" INTEGER NOT NULL DEFAULT 0,                       -- 优先级（大者先匹配）
    "conditions_encrypted" TEXT NOT NULL,                        -- 匹配条件密文（AES-256-GCM）
    "action_config_encrypted" TEXT NOT NULL,                     -- 动作配置密文（AES-256-GCM）
    "placeholder" TEXT,                                          -- 替换占位符（LEVEL_2 使用）
    "applies_to_roles" TEXT,                                     -- 生效角色（JSON string[]，null=全部）
    "applies_to_platforms" TEXT,                                 -- 生效平台（JSON string[]，null=全部）
    "scan_direction" TEXT NOT NULL DEFAULT 'all',                -- 扫描方向：in|out|all
    "recent_window_size" INTEGER NOT NULL DEFAULT 10,            -- 近期消息扫描窗口条数
    "dedup_window_seconds" INTEGER NOT NULL DEFAULT 60,          -- 告警去重时间窗（秒）
    "created_by" TEXT,                                           -- 创建人 userId
    "updated_by" TEXT,                                           -- 最后修改人 userId
    "deleted_at" TIMESTAMP(3),                                   -- 软删时间（null=未删）
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "dlp_policies_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- DLP 策略命中流水：每次命中一行（内容以 HMAC/密文留痕）
CREATE TABLE "dlp_policy_hits" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "policy_id" TEXT NOT NULL,                                   -- 命中的策略 id
    "user_id" TEXT,                                              -- 触发人 userId
    "role" TEXT,                                                 -- 触发人角色
    "platform" TEXT,                                             -- 平台
    "account_env_id" TEXT,                                       -- 账号环境 id
    "conversation_hash" TEXT,                                    -- 会话 HMAC
    "message_hash" TEXT,                                         -- 消息 HMAC
    "risk_hash" TEXT,                                            -- 风险内容 HMAC
    "level" TEXT NOT NULL,                                       -- 命中时的策略级别
    "action_taken" TEXT NOT NULL,                                -- 实际执行动作（lock/replace/alert）
    "sensitive_types" TEXT,                                      -- 命中的敏感类型（JSON string[]）
    "hit_counts" TEXT,                                           -- 各规则命中次数（JSON object）
    "metadata_encrypted" TEXT NOT NULL,                          -- 详情密文（AES-256-GCM）
    "dedup_key" TEXT,                                            -- 去重键（时间窗内合并）
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 记录时间

    CONSTRAINT "dlp_policy_hits_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- DLP 告警：策略命中产生的告警工单（可确认关闭）
CREATE TABLE "dlp_alerts" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "severity" TEXT NOT NULL,                                    -- 严重程度：low|medium|high|critical
    "status" TEXT NOT NULL DEFAULT 'open',                       -- 状态：open|acknowledged|closed
    "source" TEXT,                                               -- 告警来源（policy_engine 等）
    "user_id" TEXT,                                              -- 涉及用户 userId
    "role" TEXT,                                                 -- 涉及用户角色
    "platform" TEXT,                                             -- 平台
    "conversation_hash" TEXT,                                    -- 会话 HMAC
    "rule_ids" TEXT,                                             -- 命中规则 id 列表（JSON string[]）
    "action_taken" TEXT,                                         -- 已执行动作
    "metadata_encrypted" TEXT NOT NULL,                          -- 详情密文（AES-256-GCM）
    "dedup_key" TEXT,                                            -- 去重键
    "acknowledged_by" TEXT,                                      -- 确认人 userId
    "acknowledged_at" TIMESTAMP(3),                              -- 确认时间
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间

    CONSTRAINT "dlp_alerts_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 翻译配置：租户级翻译 Provider 配置（每租户每 provider 一行）
CREATE TABLE "translation_settings" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "provider" TEXT NOT NULL,                                    -- 翻译服务商（google/deepl 等）
    "enabled" BOOLEAN NOT NULL DEFAULT true,                     -- 是否启用
    "default_source_lang" TEXT NOT NULL DEFAULT 'auto',          -- 默认源语言（auto=自动检测）
    "default_target_lang" TEXT NOT NULL DEFAULT 'zh-cn',         -- 默认目标语言
    "fallback_provider" TEXT,                                    -- 降级备用 provider
    "fallback_enabled" BOOLEAN NOT NULL DEFAULT false,           -- 是否启用降级
    "timeout_ms" INTEGER NOT NULL DEFAULT 8000,                  -- 单次请求超时（毫秒）
    "retry_limit" INTEGER NOT NULL DEFAULT 2,                    -- 重试次数上限
    "rate_limit_per_minute" INTEGER NOT NULL DEFAULT 60,         -- 每分钟请求数限制
    "daily_quota_chars" INTEGER NOT NULL DEFAULT 100000,         -- 日字符配额
    "monthly_quota_chars" INTEGER NOT NULL DEFAULT 1000000,      -- 月字符配额
    "alert_threshold_percent" INTEGER NOT NULL DEFAULT 80,       -- 配额告警阈值（百分比）
    "config_encrypted" TEXT,                                     -- provider 密钥等配置密文（AES-256-GCM）
    "created_by" TEXT,                                           -- 创建人 userId
    "updated_by" TEXT,                                           -- 最后修改人 userId
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "translation_settings_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 翻译用量流水：每次翻译请求一行（用于配额统计与审计，不存原文）
CREATE TABLE "translation_usage" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "user_id" TEXT,                                              -- 发起人 userId
    "role" TEXT,                                                 -- 发起人角色
    "platform" TEXT,                                             -- 平台
    "account_env_id" TEXT,                                       -- 账号环境 id
    "provider" TEXT NOT NULL,                                    -- 实际使用的翻译服务商
    "direction" TEXT NOT NULL,                                   -- 方向：inbound|outbound
    "source_lang" TEXT,                                          -- 源语言
    "target_lang" TEXT NOT NULL,                                 -- 目标语言
    "char_count" INTEGER NOT NULL DEFAULT 0,                     -- 消耗字符数
    "request_count" INTEGER NOT NULL DEFAULT 1,                  -- 请求次数
    "cache_hit" BOOLEAN NOT NULL DEFAULT false,                  -- 是否命中缓存
    "safe_payload_confirmed" BOOLEAN NOT NULL DEFAULT true,      -- 是否已确认载荷安全（DLP 过检）
    "status" TEXT NOT NULL,                                      -- 结果：success|failed|fallback 等
    "trace_id_hash" TEXT,                                        -- 链路 trace id 的 HMAC
    "message_fingerprint_hash" TEXT,                             -- 消息指纹 HMAC
    "conversation_fingerprint_hash" TEXT,                        -- 会话指纹 HMAC
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 记录时间

    CONSTRAINT "translation_usage_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 翻译配额告警：用量达到阈值时生成（可确认）
CREATE TABLE "translation_quota_alerts" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "provider" TEXT NOT NULL,                                    -- 翻译服务商
    "quota_type" TEXT NOT NULL,                                  -- 配额类型：daily|monthly
    "threshold_percent" INTEGER NOT NULL,                        -- 触发阈值（百分比）
    "used_chars" INTEGER NOT NULL,                               -- 已用字符数
    "quota_chars" INTEGER NOT NULL,                              -- 配额字符总数
    "status" TEXT NOT NULL DEFAULT 'open',                       -- 状态：open|acknowledged
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "acknowledged_by" TEXT,                                      -- 确认人 userId
    "acknowledged_at" TIMESTAMP(3),                              -- 确认时间

    CONSTRAINT "translation_quota_alerts_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 术语表：翻译术语映射（MVP5.6；词条加密存储，GET 不返回明文）
CREATE TABLE "translation_glossary_terms" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "source_term_hash" TEXT NOT NULL,                            -- 源词条 HMAC（用于查找）
    "source_term_encrypted" TEXT NOT NULL,                       -- 源词条密文（AES-256-GCM）
    "target_term_encrypted" TEXT NOT NULL,                       -- 目标词条密文（AES-256-GCM）
    "source_lang" TEXT NOT NULL,                                 -- 源语言
    "target_lang" TEXT NOT NULL,                                 -- 目标语言
    "category" TEXT NOT NULL DEFAULT 'general',                  -- 分类（general/brand 等）
    "priority" INTEGER NOT NULL DEFAULT 0,                       -- 优先级（大者先应用）
    "enabled" BOOLEAN NOT NULL DEFAULT true,                     -- 是否启用
    "created_by" TEXT,                                           -- 创建人 userId
    "updated_by" TEXT,                                           -- 最后修改人 userId
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "translation_glossary_terms_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 保护词：翻译时保持原样不译的词条（品牌名等；加密存储）
CREATE TABLE "translation_protected_terms" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "term_hash" TEXT NOT NULL,                                   -- 词条 HMAC（用于查找）
    "term_encrypted" TEXT NOT NULL,                              -- 词条密文（AES-256-GCM）
    "match_type" TEXT NOT NULL DEFAULT 'exact',                  -- 匹配方式：exact|contains|regex
    "category" TEXT NOT NULL DEFAULT 'brand',                    -- 分类（brand 等）
    "enabled" BOOLEAN NOT NULL DEFAULT true,                     -- 是否启用
    "created_by" TEXT,                                           -- 创建人 userId
    "updated_by" TEXT,                                           -- 最后修改人 userId
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "translation_protected_terms_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 黑名单词：翻译前拦截/告警的违禁词条（加密存储）
CREATE TABLE "translation_blocked_terms" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "term_hash" TEXT NOT NULL,                                   -- 词条 HMAC（用于查找）
    "term_encrypted" TEXT NOT NULL,                              -- 词条密文（AES-256-GCM）
    "match_type" TEXT NOT NULL DEFAULT 'exact',                  -- 匹配方式：exact|contains|regex
    "severity" TEXT NOT NULL DEFAULT 'medium',                   -- 严重程度：low|medium|high
    "enabled" BOOLEAN NOT NULL DEFAULT true,                     -- 是否启用
    "created_by" TEXT,                                           -- 创建人 userId
    "updated_by" TEXT,                                           -- 最后修改人 userId
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "translation_blocked_terms_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 翻译质量事件：质量评分与异常标记流水（不存原文）
CREATE TABLE "translation_quality_events" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "user_id" TEXT,                                              -- 相关用户 userId
    "provider" TEXT NOT NULL,                                    -- 翻译服务商
    "direction" TEXT NOT NULL,                                   -- 方向：inbound|outbound
    "source_lang" TEXT,                                          -- 源语言
    "target_lang" TEXT NOT NULL,                                 -- 目标语言
    "message_fingerprint_hash" TEXT,                             -- 消息指纹 HMAC
    "conversation_fingerprint_hash" TEXT,                        -- 会话指纹 HMAC
    "score" INTEGER NOT NULL DEFAULT 100,                        -- 质量评分（0-100）
    "quality_flags" TEXT NOT NULL DEFAULT '[]',                  -- 质量问题标记（JSON string[]）
    "metadata_encrypted" TEXT NOT NULL,                          -- 详情密文（AES-256-GCM）
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 记录时间

    CONSTRAINT "translation_quality_events_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 内部 IM 会话（#7/MVP15 自建员工即时通讯，与 WhatsApp/Telegram 无关；消息明文存）
CREATE TABLE "im_conversations" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "type" TEXT NOT NULL,                                        -- 类型：direct（1:1）|group（群频道）
    "title" TEXT,                                                -- 群名（明文，仅 group）
    "pair_key" TEXT,                                             -- direct 去重键 HMAC(sorted(userA,userB))；group 为 null
    "created_by" TEXT NOT NULL,                                  -- 建会话人 userId
    "status" TEXT NOT NULL DEFAULT 'active',                     -- 状态：active|dissolved
    "last_msg_at" TIMESTAMP(3),                                  -- 最近一条消息时间（列表排序用）
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "im_conversations_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- IM 会话成员：会话内角色、已读位置与免打扰状态
CREATE TABLE "im_memberships" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "conversation_id" TEXT NOT NULL,                             -- 所属会话
    "user_id" TEXT NOT NULL,                                     -- 成员 userId
    "role" TEXT NOT NULL DEFAULT 'member',                       -- 会话内角色：owner|admin|member
    "last_read_message_id" TEXT,                                 -- 已读到的消息 id（计算未读数）
    "muted" BOOLEAN NOT NULL DEFAULT false,                      -- 免打扰
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 加入时间
    "left_at" TIMESTAMP(3),                                      -- 退出/被移除时间（软退，留痕）

    CONSTRAINT "im_memberships_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- IM 消息：明文存储（支持全文检索）；编辑/删除均软操作留痕
CREATE TABLE "im_messages" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "conversation_id" TEXT NOT NULL,                             -- 所属会话
    "sender_id" TEXT NOT NULL,                                   -- 发送人 userId
    "client_msg_id" TEXT,                                        -- 客户端幂等 id（重发去重）
    "type" TEXT NOT NULL DEFAULT 'text',                         -- 类型：text|image|file|system
    "body" TEXT,                                                 -- 正文（明文）
    "edited_body" TEXT,                                          -- 最新编辑内容（明文）
    "edited" BOOLEAN NOT NULL DEFAULT false,                     -- 是否被编辑过
    "deleted" BOOLEAN NOT NULL DEFAULT false,                    -- 撤回/删除（软删，正文保留留痕）
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 发送时间
    "edited_at" TIMESTAMP(3),                                    -- 最后编辑时间
    "deleted_at" TIMESTAMP(3),                                   -- 删除时间

    CONSTRAINT "im_messages_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- IM 消息修订快照：编辑/删除每次操作一行，明文，永不改写/删除
CREATE TABLE "im_message_revisions" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "message_id" TEXT NOT NULL,                                  -- 所属消息 im_messages.id
    "revision" INTEGER NOT NULL,                                 -- 修订号：0=create，1,2…=edit/delete
    "op" TEXT NOT NULL,                                          -- 操作：create|edit|delete
    "body" TEXT,                                                 -- 该时间点内容快照（明文）
    "occurred_at" TIMESTAMP(3) NOT NULL,                         -- 操作发生时间
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 记录时间

    CONSTRAINT "im_message_revisions_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "im_message_revisions" IS 'IM 消息修订快照：编辑/删除每次操作一行，明文，永不改写/删除';
COMMENT ON COLUMN "im_message_revisions"."id" IS '主键 cuid';
COMMENT ON COLUMN "im_message_revisions"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "im_message_revisions"."message_id" IS '所属消息 im_messages.id';
COMMENT ON COLUMN "im_message_revisions"."revision" IS '修订号：0=create，1,2…=edit/delete';
COMMENT ON COLUMN "im_message_revisions"."op" IS '操作：create|edit|delete';
COMMENT ON COLUMN "im_message_revisions"."body" IS '该时间点内容快照（明文）';
COMMENT ON COLUMN "im_message_revisions"."occurred_at" IS '操作发生时间';
COMMENT ON COLUMN "im_message_revisions"."created_at" IS '记录时间';

-- CreateTable
-- 用户在线态：WS 连接维护；也供顺序分配 skip_offline 使用
CREATE TABLE "user_presence" (
    "user_id" TEXT NOT NULL,                                     -- 用户 userId（主键）
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "status" TEXT NOT NULL DEFAULT 'offline',                    -- 在线态：online|offline
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 最近活跃时间

    CONSTRAINT "user_presence_pkey" PRIMARY KEY ("user_id")
);

COMMENT ON TABLE "user_presence" IS '用户在线态：WS 连接维护；也供顺序分配 skip_offline 使用';
COMMENT ON COLUMN "user_presence"."user_id" IS '用户 userId（主键）';
COMMENT ON COLUMN "user_presence"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "user_presence"."status" IS '在线态：online|offline';
COMMENT ON COLUMN "user_presence"."last_seen_at" IS '最近活跃时间';

-- CreateTable
-- 客户：跨平台联系人（#5 顺序分配·来源追踪 MVP10）
-- 号/链接敏感 → HMAC 去重 + AES 加密原文；列表脱敏，SENSITIVE_VIEW 可见原文
CREATE TABLE "customers" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "platform" TEXT NOT NULL,                                    -- 平台：whatsapp|telegram|instagram|other
    "source" TEXT NOT NULL,                                      -- 来源平台/渠道标识
    "external_ref_hash" TEXT NOT NULL,                           -- 号/链接 HMAC（去重键）
    "external_ref_enc" TEXT NOT NULL,                            -- 原始号/链接密文（AES-256-GCM）
    "display_name_enc" TEXT,                                     -- 显示名密文（AES-256-GCM）
    "origin_link_ref" TEXT,                                      -- 来自哪个客服的好友添加链接
    "env_id" TEXT,                                               -- 接收该客户的会话环境（分配范围来源）
    "assigned_user_id" TEXT,                                     -- 顺序分配到的客服 userId
    "assigned_at" TIMESTAMP(3),                                  -- 分配时间
    "status" TEXT NOT NULL DEFAULT 'active',                     -- 状态：active|closed
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 首次出现时间
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 顺序分配游标：每个分配范围一行（scope_key = env:<id> / team:<id>，per_platform 再拼 :pf:<platform>）
CREATE TABLE "assignment_state" (
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户（联合主键）
    "scope_key" TEXT NOT NULL,                                   -- 分配范围键（联合主键）
    "cursor" INTEGER NOT NULL DEFAULT 0,                         -- 轮询游标位置
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "assignment_state_pkey" PRIMARY KEY ("tenant_id","scope_key")
);

COMMENT ON TABLE "assignment_state" IS '顺序分配游标：每个分配范围一行（scope_key = env:<id> / team:<id>，per_platform 再拼 :pf:<platform>）';
COMMENT ON COLUMN "assignment_state"."tenant_id" IS '所属租户（联合主键）';
COMMENT ON COLUMN "assignment_state"."scope_key" IS '分配范围键（联合主键）';
COMMENT ON COLUMN "assignment_state"."cursor" IS '轮询游标位置';
COMMENT ON COLUMN "assignment_state"."updated_at" IS '更新时间';

-- CreateTable
-- 客户端版本发布（#8 版本发布·强制更新 MVP11/18）
-- 全局分发（tenant_id=null 供免鉴权 /updates/check）；平台+通道+版本 唯一
CREATE TABLE "app_releases" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT,                                            -- 所属租户（null=全局分发）
    "platform" TEXT NOT NULL,                                    -- 平台：mac|win
    "version" TEXT NOT NULL,                                     -- 版本号（semver x.y.z）
    "channel" TEXT NOT NULL DEFAULT 'stable',                    -- 发布通道：stable 等
    "download_url" TEXT NOT NULL,                                -- 安装包下载地址
    "file_size" INTEGER,                                         -- 安装包大小（字节）
    "sha256" TEXT NOT NULL,                                      -- 安装包 sha256 校验和
    "mandatory" BOOLEAN NOT NULL DEFAULT false,                  -- 是否强制更新
    "min_supported_version" TEXT,                                -- 最低受支持版本（低于此版一律强制）
    "release_notes" TEXT,                                        -- 版本说明
    "status" TEXT NOT NULL DEFAULT 'published',                  -- 状态：draft|published|rolled_back
    "published_by" TEXT,                                         -- 发布人 userId
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 发布时间

    CONSTRAINT "app_releases_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 聊天记录归档（#2 客户留痕 MVP7）
-- 正文/编辑内容/账户原文字段级加密；账户与会话另存 HMAC 供索引；按 (tenant, fingerprint) 幂等
-- operator_user_id = 当前操作客服，后端从 token 写入，不接受入参
CREATE TABLE "archived_messages" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "operator_user_id" TEXT,                                     -- 操作客服 userId（从 token 写入）
    "env_id" TEXT,                                               -- 账号环境 id
    "platform" TEXT NOT NULL DEFAULT 'whatsapp',                 -- 平台
    "chat_type" TEXT NOT NULL,                                   -- 会话类型：group|direct
    "conversation_ref" TEXT NOT NULL,                            -- 会话引用 HMAC(内部会话 id)
    "group_name_enc" TEXT,                                       -- 群名密文（AES-256-GCM）
    "direction" TEXT NOT NULL,                                   -- 方向：in|out
    "type" TEXT NOT NULL DEFAULT 'text',                         -- 消息类型：text|image|video|file|voice|emoji|sticker|system
    "self_account_hash" TEXT,                                    -- 己方账号 HMAC
    "self_account_enc" TEXT,                                     -- 己方账号密文
    "self_name_enc" TEXT,                                        -- 己方昵称密文
    "peer_account_hash" TEXT,                                    -- 对方账号 HMAC
    "peer_account_enc" TEXT,                                     -- 对方账号密文
    "peer_name_enc" TEXT,                                        -- 对方昵称密文
    "body_enc" TEXT,                                             -- 首版正文密文（AES-256-GCM）
    "edited_body_enc" TEXT,                                      -- 最新编辑内容密文（AES-256-GCM）
    "edited" BOOLEAN NOT NULL DEFAULT false,                     -- 是否被编辑过
    "edit_count" INTEGER NOT NULL DEFAULT 0,                     -- 编辑次数
    "deleted" BOOLEAN NOT NULL DEFAULT false,                    -- 是否被撤回/删除（软删）
    "fingerprint" TEXT NOT NULL,                                 -- 幂等指纹（客户端生成）
    "sent_at" TIMESTAMP(3),                                      -- 消息发送时间（平台侧）
    "edited_at" TIMESTAMP(3),                                    -- 最后编辑时间
    "deleted_at" TIMESTAMP(3),                                   -- 删除时间
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 采集入库时间
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "archived_messages_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 归档消息修订历史：每次编辑/删除一行，永不改写/删除（留痕）
CREATE TABLE "archived_message_revisions" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "message_id" TEXT NOT NULL,                                  -- 所属消息 archived_messages.id
    "revision" INTEGER NOT NULL,                                 -- 修订号：0=create，1,2…=edit/delete
    "op" TEXT NOT NULL,                                          -- 操作：create|edit|delete
    "operator_user_id" TEXT,                                     -- 操作客服 userId
    "body_enc" TEXT,                                             -- 该时间点内容快照密文（AES-256-GCM）
    "occurred_at" TIMESTAMP(3) NOT NULL,                         -- 操作发生时间
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 采集入库时间

    CONSTRAINT "archived_message_revisions_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 群聊归档（#4 群创建/解散留痕 MVP9）：群 id/创建人敏感 → HMAC + 加密
CREATE TABLE "archived_groups" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "operator_user_id" TEXT,                                     -- 操作客服 userId（从 token 写入）
    "env_id" TEXT,                                               -- 账号环境 id
    "platform" TEXT NOT NULL DEFAULT 'whatsapp',                 -- 平台
    "group_ref" TEXT NOT NULL,                                   -- 群引用 HMAC(群 id)，幂等键
    "group_id_enc" TEXT,                                         -- 群 id 密文（AES-256-GCM）
    "title_enc" TEXT,                                            -- 群标题密文（AES-256-GCM）
    "creator_hash" TEXT,                                         -- 创建人账号 HMAC
    "creator_enc" TEXT,                                          -- 创建人账号密文
    "creator_name_enc" TEXT,                                     -- 创建人昵称密文
    "member_count" INTEGER,                                      -- 群成员数
    "status" TEXT NOT NULL DEFAULT 'active',                     -- 状态：active|dissolved
    "created_at_src" TIMESTAMP(3),                               -- 群创建时间（平台侧）
    "updated_at_src" TIMESTAMP(3),                               -- 群更新时间（平台侧）
    "dissolved_at" TIMESTAMP(3),                                 -- 解散时间
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 采集入库时间
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "archived_groups_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 群生命周期事件流水：建群/改标题/人数变化/解散各一行（全量留痕与人数趋势）
CREATE TABLE "archived_group_events" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "group_id" TEXT NOT NULL,                                    -- 归属 archived_groups.id
    "event" TEXT NOT NULL,                                       -- 事件：created|title_changed|member_count_changed|updated|dissolved
    "operator_user_id" TEXT,                                     -- 操作客服 userId
    "title_enc" TEXT,                                            -- 事件时群标题密文
    "member_count" INTEGER,                                      -- 事件时群成员数
    "actor_hash" TEXT,                                           -- 平台侧触发者 HMAC（与 operator 区分）
    "occurred_at" TIMESTAMP(3) NOT NULL,                         -- 事件发生时间
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 采集入库时间

    CONSTRAINT "archived_group_events_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 客服设备（#3 管理员接管 MVP8）：设备经管理员扫码绑定
CREATE TABLE "devices" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "user_id" TEXT NOT NULL,                                     -- 归属客服 userId
    "fingerprint" TEXT NOT NULL,                                 -- 设备指纹（租户内唯一）
    "name" TEXT,                                                 -- 设备名称
    "platform" TEXT,                                             -- 平台：mac|win
    "status" TEXT NOT NULL DEFAULT 'bound',                      -- 状态：bound|revoked
    "bound_by_user_id" TEXT,                                     -- 扫码绑定的管理员 userId
    "bound_at" TIMESTAMP(3),                                     -- 绑定时间
    "last_seen_at" TIMESTAMP(3),                                 -- 最近活跃时间
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- 设备绑定令牌：客服端生成的短时令牌（二维码载荷），管理员扫码后消费
CREATE TABLE "device_binding_tokens" (
    "token" TEXT NOT NULL,                                       -- 令牌（主键）
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "user_id" TEXT NOT NULL,                                     -- 出示二维码的客服 userId
    "fingerprint" TEXT NOT NULL,                                 -- 设备指纹
    "name" TEXT,                                                 -- 设备名称
    "platform" TEXT,                                             -- 平台：mac|win
    "expires_at" TIMESTAMP(3) NOT NULL,                          -- 过期时间
    "consumed_at" TIMESTAMP(3),                                  -- 消费时间（null=未使用）
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间

    CONSTRAINT "device_binding_tokens_pkey" PRIMARY KEY ("token")
);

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

-- CreateTable
-- 管理员接管会话：管理员置接管标识，客户端据此遮罩（推送走 /realtime takeover.changed）
CREATE TABLE "takeover_sessions" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "target_user_id" TEXT NOT NULL,                              -- 被接管客服 userId
    "by_user_id" TEXT NOT NULL,                                  -- 发起接管的管理员 userId
    "env_id" TEXT,                                               -- 账号环境 id（null=全部）
    "status" TEXT NOT NULL DEFAULT 'active',                     -- 状态：active|released
    "reason_code" TEXT,                                          -- 接管原因码
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 接管开始时间
    "released_at" TIMESTAMP(3),                                  -- 释放时间

    CONSTRAINT "takeover_sessions_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- TTS API Key：文字转语音服务商密钥（ElevenLabs 等；密钥加密存储）
CREATE TABLE "tts_api_keys" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "provider" TEXT NOT NULL DEFAULT 'elevenlabs',               -- 服务商
    "name" TEXT NOT NULL,                                        -- Key 名称
    "encrypted_api_key" TEXT NOT NULL,                           -- API Key 密文（AES-256-GCM）
    "masked_api_key" TEXT NOT NULL,                              -- 脱敏展示用 Key（如 sk-***abc）
    "enabled" BOOLEAN NOT NULL DEFAULT true,                     -- 是否启用
    "remark" TEXT,                                               -- 备注
    "created_by" TEXT,                                           -- 创建人 userId
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "tts_api_keys_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- TTS 声音克隆：账号级克隆任务与生成的声音
CREATE TABLE "tts_voice_clones" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "account_id" TEXT NOT NULL,                                  -- 归属账号（客服）id
    "api_key_id" TEXT NOT NULL,                                  -- 使用的 API Key
    "template_id" TEXT,                                          -- 克隆完成后生成的模板 id（一对一）
    "voice_name" TEXT NOT NULL,                                  -- 声音名称
    "elevenlabs_voice_id" TEXT,                                  -- ElevenLabs 侧 voice id
    "language" TEXT NOT NULL DEFAULT 'zh',                       -- 语言：zh|en
    "status" TEXT NOT NULL,                                      -- 状态：cloning|ready|failed
    "error_message" TEXT,                                        -- 失败原因
    "sample_count" INTEGER NOT NULL DEFAULT 0,                   -- 上传的音频样本数
    "consent_confirmed" BOOLEAN NOT NULL DEFAULT false,          -- 是否已确认声音授权同意
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "tts_voice_clones_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- TTS 模板：语音合成参数模板（声音、模型、语速等）
CREATE TABLE "tts_templates" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "template_name" TEXT NOT NULL,                               -- 模板名称
    "provider" TEXT NOT NULL DEFAULT 'elevenlabs',               -- 服务商
    "api_key_id" TEXT NOT NULL,                                  -- 使用的 API Key
    "model_id" TEXT NOT NULL,                                    -- 服务商模型 id
    "voice_id" TEXT NOT NULL,                                    -- 服务商声音 id
    "voice_name" TEXT NOT NULL,                                  -- 声音名称
    "language" TEXT NOT NULL,                                    -- 语言：zh|en
    "stability" DOUBLE PRECISION NOT NULL DEFAULT 0.5,           -- 稳定度（0-1）
    "similarity_boost" DOUBLE PRECISION NOT NULL DEFAULT 0.75,   -- 相似度增强（0-1）
    "style" DOUBLE PRECISION NOT NULL DEFAULT 0,                 -- 风格夸张度（0-1）
    "speed" DOUBLE PRECISION NOT NULL DEFAULT 1,                 -- 语速倍率
    "output_format" TEXT NOT NULL DEFAULT 'mp3_44100_128',       -- 输出音频格式
    "enabled" BOOLEAN NOT NULL DEFAULT true,                     -- 是否启用
    "is_voice_clone" BOOLEAN NOT NULL DEFAULT false,             -- 是否为克隆声音模板
    "owner_account_id" TEXT,                                     -- 克隆模板归属账号（null=公共模板）
    "remark" TEXT,                                               -- 备注
    "created_by" TEXT,                                           -- 创建人 userId
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "tts_templates_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
-- TTS 模板-账号授权：模板对哪些账号可用（多对多）
CREATE TABLE "tts_template_accounts" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "template_id" TEXT NOT NULL,                                 -- 模板 id
    "account_id" TEXT NOT NULL,                                  -- 授权账号（客服）id
    "account_role" TEXT NOT NULL,                                -- 授权时账号角色
    "enabled" BOOLEAN NOT NULL DEFAULT true,                     -- 是否启用
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
    "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

    CONSTRAINT "tts_template_accounts_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "tts_template_accounts" IS 'TTS 模板-账号授权：模板对哪些账号可用（多对多）';
COMMENT ON COLUMN "tts_template_accounts"."id" IS '主键 cuid';
COMMENT ON COLUMN "tts_template_accounts"."template_id" IS '模板 id';
COMMENT ON COLUMN "tts_template_accounts"."account_id" IS '授权账号（客服）id';
COMMENT ON COLUMN "tts_template_accounts"."account_role" IS '授权时账号角色';
COMMENT ON COLUMN "tts_template_accounts"."enabled" IS '是否启用';
COMMENT ON COLUMN "tts_template_accounts"."created_at" IS '创建时间';
COMMENT ON COLUMN "tts_template_accounts"."updated_at" IS '更新时间';

-- CreateTable
-- TTS 生成日志：每次语音合成一行（文本只存哈希，不存原文）
CREATE TABLE "tts_generate_logs" (
    "id" TEXT NOT NULL,                                          -- 主键 cuid
    "tenant_id" TEXT NOT NULL,                                   -- 所属租户
    "template_id" TEXT NOT NULL,                                 -- 使用的模板 id
    "api_key_id" TEXT,                                           -- 使用的 API Key（Key 删除后置 null）
    "account_id" TEXT NOT NULL,                                  -- 发起账号（客服）id
    "chat_id" TEXT,                                              -- 关联聊天会话 id
    "text_hash" TEXT NOT NULL,                                   -- 合成文本哈希（不存原文）
    "char_count" INTEGER,                                        -- 文本字符数
    "language" TEXT NOT NULL,                                    -- 语言
    "provider" TEXT NOT NULL,                                    -- 服务商
    "voice_id" TEXT NOT NULL,                                    -- 声音 id
    "model_id" TEXT NOT NULL,                                    -- 模型 id
    "audio_url" TEXT,                                            -- 生成音频地址
    "duration" DOUBLE PRECISION,                                 -- 音频时长（秒）
    "file_size" INTEGER,                                         -- 音频文件大小（字节）
    "status" TEXT NOT NULL,                                      -- 状态：success|failed|sent|attach_only
    "error_message" TEXT,                                        -- 失败原因
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 生成时间

    CONSTRAINT "tts_generate_logs_pkey" PRIMARY KEY ("id")
);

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


-- CreateTable
-- WA 在线态：桌面心跳上报的 WhatsApp 账号 + 进行中会话快照（Admin/Agent 同一套；账号/会话敏感 → HMAC + 加密）
CREATE TABLE "wa_live_presences" (
                                     "id" TEXT NOT NULL,                                          -- 主键 cuid
                                     "tenant_id" TEXT NOT NULL,                                   -- 所属租户
                                     "user_id" TEXT NOT NULL,                                     -- 上报心跳的客服 userId
                                     "env_id" TEXT,                                               -- 账号环境 id
                                     "wa_account_hash" TEXT NOT NULL,                             -- WA 账号 HMAC（查找/去重）
                                     "wa_account_enc" TEXT,                                       -- WA 账号密文（AES-256-GCM）
                                     "conversation_ref" TEXT NOT NULL,                            -- 会话引用 HMAC
                                     "conversation_id_enc" TEXT,                                  -- 会话 id 密文（AES-256-GCM）
                                     "chat_type" TEXT NOT NULL DEFAULT 'direct',                 -- 会话类型：direct|group
                                     "peer_name_enc" TEXT,                                        -- 对端昵称密文（AES-256-GCM）
                                     "peer_account_enc" TEXT,                                     -- 对端账号密文（AES-256-GCM）
                                     "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 最近心跳时间
                                     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,   -- 创建时间

                                     CONSTRAINT "wa_live_presences_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "wa_live_presences" IS 'WA 在线态：桌面心跳上报的 WhatsApp 账号 + 进行中会话快照（Admin/Agent 同一套；账号/会话敏感 → HMAC + 加密）';
COMMENT ON COLUMN "wa_live_presences"."id" IS '主键 cuid';
COMMENT ON COLUMN "wa_live_presences"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "wa_live_presences"."user_id" IS '上报心跳的客服 userId';
COMMENT ON COLUMN "wa_live_presences"."env_id" IS '账号环境 id';
COMMENT ON COLUMN "wa_live_presences"."wa_account_hash" IS 'WA 账号 HMAC（查找/去重）';
COMMENT ON COLUMN "wa_live_presences"."wa_account_enc" IS 'WA 账号密文（AES-256-GCM）';
COMMENT ON COLUMN "wa_live_presences"."conversation_ref" IS '会话引用 HMAC';
COMMENT ON COLUMN "wa_live_presences"."conversation_id_enc" IS '会话 id 密文（AES-256-GCM）';
COMMENT ON COLUMN "wa_live_presences"."chat_type" IS '会话类型：direct|group';
COMMENT ON COLUMN "wa_live_presences"."peer_name_enc" IS '对端昵称密文（AES-256-GCM）';
COMMENT ON COLUMN "wa_live_presences"."peer_account_enc" IS '对端账号密文（AES-256-GCM）';
COMMENT ON COLUMN "wa_live_presences"."last_seen_at" IS '最近心跳时间';
COMMENT ON COLUMN "wa_live_presences"."created_at" IS '创建时间';

-- CreateTable
-- 素材管理：MinIO 文件存储（图片/视频/文本/文件）
CREATE TABLE "media_files" (
                               "id" TEXT NOT NULL,                                          -- 主键 cuid
                               "tenant_id" TEXT NOT NULL,                                   -- 所属租户
                               "name" TEXT NOT NULL,                                        -- 素材名称
                               "type" TEXT NOT NULL,                                        -- 类型：image|video|text|file
                               "mime_type" TEXT NOT NULL,                                   -- MIME 类型
                               "size" INTEGER NOT NULL,                                     -- 文件大小（字节）
                               "bucket_key" TEXT NOT NULL,                                  -- MinIO object key
                               "access_mode" TEXT NOT NULL DEFAULT 'presigned',            -- 访问方式：public|presigned
                               "status" TEXT NOT NULL DEFAULT 'active',                    -- 状态：active|deleted
                               "uploaded_by" TEXT NOT NULL,                                 -- 上传人 userId
                               "remark" TEXT,                                               -- 备注
                               "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 创建时间
                               "updated_at" TIMESTAMP(3) NOT NULL,                          -- 更新时间

                               CONSTRAINT "media_files_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "media_files" IS '素材管理：MinIO 文件存储（图片/视频/文本/文件）';
COMMENT ON COLUMN "media_files"."id" IS '主键 cuid';
COMMENT ON COLUMN "media_files"."tenant_id" IS '所属租户';
COMMENT ON COLUMN "media_files"."name" IS '素材名称';
COMMENT ON COLUMN "media_files"."type" IS '类型：image|video|text|file';
COMMENT ON COLUMN "media_files"."mime_type" IS 'MIME 类型';
COMMENT ON COLUMN "media_files"."size" IS '文件大小（字节）';
COMMENT ON COLUMN "media_files"."bucket_key" IS 'MinIO object key';
COMMENT ON COLUMN "media_files"."access_mode" IS '访问方式：public|presigned';
COMMENT ON COLUMN "media_files"."status" IS '状态：active|deleted';
COMMENT ON COLUMN "media_files"."uploaded_by" IS '上传人 userId';
COMMENT ON COLUMN "media_files"."remark" IS '备注';
COMMENT ON COLUMN "media_files"."created_at" IS '创建时间';
COMMENT ON COLUMN "media_files"."updated_at" IS '更新时间';

-- ============================================================================
-- 索引
-- ============================================================================

-- CreateIndex
CREATE INDEX "ix_user_tenant_emailhash" ON "users"("tenant_id", "email_hash");

-- CreateIndex
CREATE INDEX "ix_user_tenant_role" ON "users"("tenant_id", "role");

-- CreateIndex — 用户名租户内唯一
CREATE UNIQUE INDEX "uq_user_tenant_username" ON "users"("tenant_id", "username");

-- CreateIndex
CREATE INDEX "ix_refresh_user" ON "refresh_tokens"("user_id");

-- CreateIndex
CREATE INDEX "ix_refresh_tokenhash" ON "refresh_tokens"("token_hash");

-- CreateIndex — 同一角色同一能力仅一条开关
CREATE UNIQUE INDEX "uq_permission_role_capability" ON "permissions"("role", "capability");

-- CreateIndex
CREATE INDEX "ix_env_tenant" ON "account_envs"("tenant_id");

-- CreateIndex
CREATE INDEX "ix_env_owner" ON "account_envs"("owner_user_id");

-- CreateIndex
CREATE INDEX "ix_env_assignee" ON "account_envs"("assigned_user_id");

-- CreateIndex
CREATE INDEX "ix_audit_tenant_created" ON "audit_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_audit_user_created" ON "audit_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_audit_action" ON "audit_logs"("action_type");

-- CreateIndex — 配置键租户内唯一
CREATE UNIQUE INDEX "uq_setting_tenant_key" ON "system_settings"("tenant_id", "key");

-- CreateIndex
CREATE INDEX "dlp_policies_tenant_id_enabled_idx" ON "dlp_policies"("tenant_id", "enabled");

-- CreateIndex
CREATE INDEX "dlp_policies_tenant_id_level_idx" ON "dlp_policies"("tenant_id", "level");

-- CreateIndex
CREATE INDEX "dlp_policy_hits_tenant_id_created_at_idx" ON "dlp_policy_hits"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "dlp_policy_hits_tenant_id_policy_id_idx" ON "dlp_policy_hits"("tenant_id", "policy_id");

-- CreateIndex
CREATE INDEX "dlp_alerts_tenant_id_status_created_at_idx" ON "dlp_alerts"("tenant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "ix_translation_setting_tenant_enabled" ON "translation_settings"("tenant_id", "enabled");

-- CreateIndex — 每租户每 provider 仅一份配置
CREATE UNIQUE INDEX "uq_translation_setting_tenant_provider" ON "translation_settings"("tenant_id", "provider");

-- CreateIndex
CREATE INDEX "ix_translation_usage_tenant_created" ON "translation_usage"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_translation_usage_tenant_provider_created" ON "translation_usage"("tenant_id", "provider", "created_at");

-- CreateIndex
CREATE INDEX "ix_translation_usage_user_created" ON "translation_usage"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_translation_quota_alert_tenant_status_created" ON "translation_quota_alerts"("tenant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "ix_translation_quota_alert_tenant_provider_type" ON "translation_quota_alerts"("tenant_id", "provider", "quota_type");

-- CreateIndex
CREATE INDEX "ix_glossary_tenant_langs_enabled" ON "translation_glossary_terms"("tenant_id", "source_lang", "target_lang", "enabled");

-- CreateIndex
CREATE INDEX "ix_glossary_tenant_hash" ON "translation_glossary_terms"("tenant_id", "source_term_hash");

-- CreateIndex
CREATE INDEX "ix_protected_term_tenant_enabled" ON "translation_protected_terms"("tenant_id", "enabled");

-- CreateIndex
CREATE INDEX "ix_protected_term_tenant_hash" ON "translation_protected_terms"("tenant_id", "term_hash");

-- CreateIndex
CREATE INDEX "ix_blocked_term_tenant_enabled" ON "translation_blocked_terms"("tenant_id", "enabled");

-- CreateIndex
CREATE INDEX "ix_blocked_term_tenant_hash" ON "translation_blocked_terms"("tenant_id", "term_hash");

-- CreateIndex
CREATE INDEX "ix_quality_event_tenant_created" ON "translation_quality_events"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_quality_event_tenant_provider" ON "translation_quality_events"("tenant_id", "provider");

-- CreateIndex
CREATE INDEX "ix_quality_event_tenant_score" ON "translation_quality_events"("tenant_id", "score");

-- CreateIndex — 会话列表（按类型+最近消息时间）
CREATE INDEX "ix_im_conv_list" ON "im_conversations"("tenant_id", "type", "last_msg_at");

-- CreateIndex — direct 会话去重（pair_key=null 的 group 互不冲突）
CREATE UNIQUE INDEX "uq_im_pair" ON "im_conversations"("tenant_id", "pair_key");

-- CreateIndex
CREATE INDEX "ix_im_member_user" ON "im_memberships"("tenant_id", "user_id");

-- CreateIndex — 同一会话同一成员仅一条
CREATE UNIQUE INDEX "uq_im_member" ON "im_memberships"("conversation_id", "user_id");

-- CreateIndex — 历史消息翻页
CREATE INDEX "ix_im_msg_conv_time" ON "im_messages"("conversation_id", "created_at");

-- CreateIndex — 客户端幂等（client_msg_id=null 不冲突）
CREATE UNIQUE INDEX "uq_im_msg_client" ON "im_messages"("conversation_id", "client_msg_id");

-- CreateIndex — 每条消息修订号唯一
CREATE UNIQUE INDEX "uq_im_msg_rev" ON "im_message_revisions"("message_id", "revision");

-- CreateIndex
CREATE INDEX "ix_presence" ON "user_presence"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "ix_customer_assignee" ON "customers"("tenant_id", "assigned_user_id");

-- CreateIndex
CREATE INDEX "ix_customer_source" ON "customers"("tenant_id", "source");

-- CreateIndex — 客户去重：租户+平台+号/链接 HMAC 唯一
CREATE UNIQUE INDEX "uq_customer_ref" ON "customers"("tenant_id", "platform", "external_ref_hash");

-- CreateIndex
CREATE INDEX "ix_release_platform" ON "app_releases"("platform", "status");

-- CreateIndex — 同平台+通道+版本唯一
CREATE UNIQUE INDEX "uq_release_ver" ON "app_releases"("platform", "channel", "version");

-- CreateIndex
CREATE INDEX "ix_archive_env" ON "archived_messages"("tenant_id", "env_id", "captured_at");

-- CreateIndex
CREATE INDEX "ix_archive_operator" ON "archived_messages"("tenant_id", "operator_user_id", "captured_at");

-- CreateIndex
CREATE INDEX "ix_archive_conv" ON "archived_messages"("tenant_id", "conversation_ref");

-- CreateIndex
CREATE INDEX "ix_archive_chattype" ON "archived_messages"("tenant_id", "chat_type");

-- CreateIndex — 归档幂等：租户+指纹唯一
CREATE UNIQUE INDEX "uq_archive_fingerprint" ON "archived_messages"("tenant_id", "fingerprint");

-- CreateIndex
CREATE INDEX "ix_revision_msg" ON "archived_message_revisions"("tenant_id", "message_id");

-- CreateIndex — 每条归档消息修订号唯一
CREATE UNIQUE INDEX "uq_revision_msg_rev" ON "archived_message_revisions"("message_id", "revision");

-- CreateIndex
CREATE INDEX "ix_group_status" ON "archived_groups"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "ix_group_env" ON "archived_groups"("tenant_id", "env_id");

-- CreateIndex
CREATE INDEX "ix_group_operator" ON "archived_groups"("tenant_id", "operator_user_id");

-- CreateIndex — 群归档幂等：租户+群 HMAC 唯一
CREATE UNIQUE INDEX "uq_group_ref" ON "archived_groups"("tenant_id", "group_ref");

-- CreateIndex
CREATE INDEX "ix_group_event" ON "archived_group_events"("tenant_id", "group_id", "occurred_at");

-- CreateIndex
CREATE INDEX "ix_device_user" ON "devices"("tenant_id", "user_id");

-- CreateIndex — 设备指纹租户内唯一
CREATE UNIQUE INDEX "uq_device_fp" ON "devices"("tenant_id", "fingerprint");

-- CreateIndex
CREATE INDEX "ix_bindtoken_exp" ON "device_binding_tokens"("tenant_id", "expires_at");

-- CreateIndex
CREATE INDEX "ix_takeover_target" ON "takeover_sessions"("tenant_id", "target_user_id", "status");

-- CreateIndex
CREATE INDEX "ix_tts_api_key_tenant_enabled" ON "tts_api_keys"("tenant_id", "enabled");

-- CreateIndex — 一个模板至多对应一个声音克隆
CREATE UNIQUE INDEX "tts_voice_clones_template_id_key" ON "tts_voice_clones"("template_id");

-- CreateIndex
CREATE INDEX "ix_tts_voice_clone_account_created" ON "tts_voice_clones"("tenant_id", "account_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_tts_template_tenant_enabled" ON "tts_templates"("tenant_id", "enabled");

-- CreateIndex
CREATE INDEX "ix_tts_template_api_key" ON "tts_templates"("api_key_id");

-- CreateIndex
CREATE INDEX "ix_tts_template_owner_account" ON "tts_templates"("owner_account_id");

-- CreateIndex
CREATE INDEX "ix_tts_template_account_user" ON "tts_template_accounts"("account_id", "enabled");

-- CreateIndex — 同一模板同一账号仅一条授权
CREATE UNIQUE INDEX "uq_tts_template_account" ON "tts_template_accounts"("template_id", "account_id");

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_tenant_created" ON "tts_generate_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_account_created" ON "tts_generate_logs"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_api_key_created" ON "tts_generate_logs"("api_key_id", "created_at");

-- ============================================================================
-- 外键
-- ============================================================================

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_envs" ADD CONSTRAINT "account_envs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_envs" ADD CONSTRAINT "account_envs_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_envs" ADD CONSTRAINT "account_envs_assigned_user_id_fkey" FOREIGN KEY ("assigned_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "translation_settings" ADD CONSTRAINT "translation_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "translation_usage" ADD CONSTRAINT "translation_usage_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "translation_usage" ADD CONSTRAINT "translation_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "translation_quota_alerts" ADD CONSTRAINT "translation_quota_alerts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tts_voice_clones" ADD CONSTRAINT "tts_voice_clones_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "tts_api_keys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tts_voice_clones" ADD CONSTRAINT "tts_voice_clones_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tts_templates" ADD CONSTRAINT "tts_templates_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "tts_api_keys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tts_template_accounts" ADD CONSTRAINT "tts_template_accounts_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tts_generate_logs" ADD CONSTRAINT "tts_generate_logs_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tts_generate_logs" ADD CONSTRAINT "tts_generate_logs_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "tts_api_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "ix_wa_live_user" ON "wa_live_presences"("tenant_id", "user_id", "last_seen_at");

-- CreateIndex
CREATE INDEX "ix_wa_live_seen" ON "wa_live_presences"("tenant_id", "last_seen_at");

-- CreateIndex — 同一租户+客服+账号+会话唯一（心跳 upsert 幂等）
CREATE UNIQUE INDEX "uq_wa_live_presence" ON "wa_live_presences"("tenant_id", "user_id", "wa_account_hash", "conversation_ref");

-- CreateIndex
CREATE INDEX "ix_media_tenant_type_status" ON "media_files"("tenant_id", "type", "status");

-- CreateIndex
CREATE INDEX "ix_media_tenant_created" ON "media_files"("tenant_id", "created_at");
