-- CreateTable
CREATE TABLE "tenants" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "nickname" TEXT NOT NULL DEFAULT '',
    "email_hash" TEXT,
    "email_encrypted" TEXT,
    "password_hash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'Agent',
    "status" TEXT NOT NULL DEFAULT 'active',
    "translation_enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowed_send_languages" TEXT NOT NULL DEFAULT '["en"]',
    "delete_unrestricted" BOOLEAN NOT NULL DEFAULT false,
    "permission_version" INTEGER NOT NULL DEFAULT 1,
    "last_login_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "revoked_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "role" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL DEFAULT false
);

-- CreateTable
CREATE TABLE "session_env_groups" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "session_env_groups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "session_env_groups_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "account_envs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'whatsapp',
    "name" TEXT NOT NULL,
    "group_id" TEXT,
    "owner_user_id" TEXT,
    "assigned_user_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "protocol_code_hash" TEXT,
    "partition_random_key" TEXT,
    "metadata_encrypted" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "account_envs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "account_envs_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "session_env_groups" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "account_envs_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "account_envs_assigned_user_id_fkey" FOREIGN KEY ("assigned_user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "protocol_env_registries" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "protocol_code_hash" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "snapshot_encrypted" TEXT,
    "login_state_encrypted" TEXT,
    "config_encrypted" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "protocol_env_registries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "protocol_accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "phone_encrypted" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending_authorization',
    "auth_encrypted" TEXT,
    "last_error_code" TEXT,
    "last_connected_at" DATETIME,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "protocol_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT,
    "user_id" TEXT,
    "role" TEXT,
    "action_type" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id_hash" TEXT,
    "reason_code" TEXT,
    "metadata_encrypted" TEXT,
    "ip_hash" TEXT,
    "user_agent_hash" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "client_crash_reports" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "process" TEXT NOT NULL,
    "error_name" TEXT,
    "stack" TEXT,
    "reason" TEXT,
    "exit_code" INTEGER,
    "app_version" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "electron_version" TEXT NOT NULL,
    "occurred_at" DATETIME NOT NULL,
    "received_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "system_settings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value_encrypted" TEXT NOT NULL,
    "updated_by" TEXT,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "system_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "dlp_policies" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "level" TEXT NOT NULL,
    "rule_type" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "conditions_encrypted" TEXT NOT NULL,
    "action_config_encrypted" TEXT NOT NULL,
    "placeholder" TEXT,
    "applies_to_roles" TEXT,
    "applies_to_platforms" TEXT,
    "scan_direction" TEXT NOT NULL DEFAULT 'all',
    "recent_window_size" INTEGER NOT NULL DEFAULT 10,
    "dedup_window_seconds" INTEGER NOT NULL DEFAULT 60,
    "created_by" TEXT,
    "updated_by" TEXT,
    "deleted_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "dlp_policy_hits" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "user_id" TEXT,
    "role" TEXT,
    "platform" TEXT,
    "account_env_id" TEXT,
    "conversation_hash" TEXT,
    "message_hash" TEXT,
    "risk_hash" TEXT,
    "level" TEXT NOT NULL,
    "action_taken" TEXT NOT NULL,
    "sensitive_types" TEXT,
    "hit_counts" TEXT,
    "metadata_encrypted" TEXT NOT NULL,
    "dedup_key" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "dlp_alerts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "source" TEXT,
    "user_id" TEXT,
    "role" TEXT,
    "platform" TEXT,
    "conversation_hash" TEXT,
    "rule_ids" TEXT,
    "action_taken" TEXT,
    "metadata_encrypted" TEXT NOT NULL,
    "dedup_key" TEXT,
    "acknowledged_by" TEXT,
    "acknowledged_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "dlp_session_locks" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "username" TEXT,
    "role" TEXT,
    "platform" TEXT,
    "account_env_id" TEXT,
    "conversation_hash" TEXT,
    "lock_source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'locked',
    "rule_ids" TEXT,
    "lock_reason" TEXT,
    "pending_exclusion_message_ids" TEXT,
    "metadata_encrypted" TEXT NOT NULL,
    "dedup_key" TEXT,
    "alert_id" TEXT,
    "locked_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unlocked_at" DATETIME,
    "unlocked_by" TEXT,
    "unlock_reason" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "dlp_recent_exclusions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_env_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "conversation_hash" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "source_lock_id" TEXT,
    "created_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "translation_settings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "default_source_lang" TEXT NOT NULL DEFAULT 'auto',
    "default_target_lang" TEXT NOT NULL DEFAULT 'zh-cn',
    "fallback_provider" TEXT,
    "fallback_enabled" BOOLEAN NOT NULL DEFAULT false,
    "timeout_ms" INTEGER NOT NULL DEFAULT 8000,
    "retry_limit" INTEGER NOT NULL DEFAULT 2,
    "rate_limit_per_minute" INTEGER NOT NULL DEFAULT 60,
    "daily_quota_chars" INTEGER NOT NULL DEFAULT 100000,
    "monthly_quota_chars" INTEGER NOT NULL DEFAULT 1000000,
    "alert_threshold_percent" INTEGER NOT NULL DEFAULT 80,
    "config_encrypted" TEXT,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "translation_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "translation_usage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT,
    "role" TEXT,
    "platform" TEXT,
    "account_env_id" TEXT,
    "provider" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "source_lang" TEXT,
    "target_lang" TEXT NOT NULL,
    "char_count" INTEGER NOT NULL DEFAULT 0,
    "request_count" INTEGER NOT NULL DEFAULT 1,
    "cache_hit" BOOLEAN NOT NULL DEFAULT false,
    "safe_payload_confirmed" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL,
    "trace_id_hash" TEXT,
    "message_fingerprint_hash" TEXT,
    "conversation_fingerprint_hash" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "translation_usage_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "translation_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "translation_quota_alerts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "quota_type" TEXT NOT NULL,
    "threshold_percent" INTEGER NOT NULL,
    "used_chars" INTEGER NOT NULL,
    "quota_chars" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledged_by" TEXT,
    "acknowledged_at" DATETIME,
    CONSTRAINT "translation_quota_alerts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "translation_glossary_terms" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "source_term_hash" TEXT NOT NULL,
    "source_term_encrypted" TEXT NOT NULL,
    "target_term_encrypted" TEXT NOT NULL,
    "source_lang" TEXT NOT NULL,
    "target_lang" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'general',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "translation_protected_terms" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "term_hash" TEXT NOT NULL,
    "term_encrypted" TEXT NOT NULL,
    "match_type" TEXT NOT NULL DEFAULT 'exact',
    "category" TEXT NOT NULL DEFAULT 'brand',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "translation_blocked_terms" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "term_hash" TEXT NOT NULL,
    "term_encrypted" TEXT NOT NULL,
    "match_type" TEXT NOT NULL DEFAULT 'exact',
    "severity" TEXT NOT NULL DEFAULT 'medium',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "translation_quality_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT,
    "provider" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "source_lang" TEXT,
    "target_lang" TEXT NOT NULL,
    "message_fingerprint_hash" TEXT,
    "conversation_fingerprint_hash" TEXT,
    "score" INTEGER NOT NULL DEFAULT 100,
    "quality_flags" TEXT NOT NULL DEFAULT '[]',
    "metadata_encrypted" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "im_conversations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT,
    "pair_key" TEXT,
    "created_by" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "last_msg_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "im_memberships" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "last_read_message_id" TEXT,
    "muted" BOOLEAN NOT NULL DEFAULT false,
    "joined_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" DATETIME
);

-- CreateTable
CREATE TABLE "im_messages" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "client_msg_id" TEXT,
    "type" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT,
    "edited_body" TEXT,
    "edited" BOOLEAN NOT NULL DEFAULT false,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "storage_key" TEXT,
    "file_name" TEXT,
    "mime_type" TEXT,
    "file_size" INTEGER,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" DATETIME,
    "deleted_at" DATETIME
);

-- CreateTable
CREATE TABLE "im_message_revisions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "op" TEXT NOT NULL,
    "body" TEXT,
    "occurred_at" DATETIME NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "user_presence" (
    "user_id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'offline',
    "last_seen_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "customers" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "external_ref_hash" TEXT NOT NULL,
    "external_ref_enc" TEXT NOT NULL,
    "display_name_enc" TEXT,
    "origin_link_ref" TEXT,
    "env_id" TEXT,
    "assigned_user_id" TEXT,
    "assigned_at" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'active',
    "first_seen_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "customer_profiles" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "env_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "conversation_ref" TEXT NOT NULL,
    "conversation_id_enc" TEXT NOT NULL,
    "peer_name_enc" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
    "region" TEXT NOT NULL DEFAULT '',
    "language" TEXT NOT NULL DEFAULT '',
    "phone_masked" TEXT NOT NULL DEFAULT '',
    "email_masked" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "tags_json" TEXT NOT NULL DEFAULT '[]',
    "recharge_history_placeholder" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT '',
    "risk" TEXT NOT NULL DEFAULT '',
    "ai_summary" TEXT NOT NULL DEFAULT '',
    "follow_ups_json" TEXT NOT NULL DEFAULT '[]',
    "agent_note" TEXT NOT NULL DEFAULT '',
    "ai_init_status" TEXT NOT NULL DEFAULT 'none',
    "ai_init_at" DATETIME,
    "ai_init_payload_enc" TEXT,
    "updated_by_user_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "assignment_state" (
    "tenant_id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "cursor" INTEGER NOT NULL DEFAULT 0,
    "updated_at" DATETIME NOT NULL,

    PRIMARY KEY ("tenant_id", "scope_key")
);

-- CreateTable
CREATE TABLE "app_releases" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT,
    "platform" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'stable',
    "download_url" TEXT NOT NULL,
    "file_size" INTEGER,
    "sha256" TEXT NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "min_supported_version" TEXT,
    "release_notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'published',
    "published_by" TEXT,
    "published_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "artifact_id" TEXT
);

-- CreateTable
CREATE TABLE "release_artifacts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT,
    "platform" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "bucket_key" TEXT NOT NULL,
    "download_url" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "mime_type" TEXT NOT NULL,
    "uploaded_by" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "archived_messages" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "operator_user_id" TEXT,
    "env_id" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'whatsapp',
    "chat_type" TEXT NOT NULL,
    "conversation_ref" TEXT NOT NULL,
    "group_name_enc" TEXT,
    "direction" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'text',
    "self_account_hash" TEXT,
    "self_account_enc" TEXT,
    "self_name_enc" TEXT,
    "peer_account_hash" TEXT,
    "peer_account_enc" TEXT,
    "peer_name_enc" TEXT,
    "body_enc" TEXT,
    "pre_send_body_enc" TEXT,
    "edited_body_enc" TEXT,
    "edited" BOOLEAN NOT NULL DEFAULT false,
    "edit_count" INTEGER NOT NULL DEFAULT 0,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "fingerprint" TEXT NOT NULL,
    "sent_at" DATETIME,
    "edited_at" DATETIME,
    "deleted_at" DATETIME,
    "captured_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "archived_message_revisions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "op" TEXT NOT NULL,
    "operator_user_id" TEXT,
    "body_enc" TEXT,
    "occurred_at" DATETIME NOT NULL,
    "captured_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "archived_groups" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "operator_user_id" TEXT,
    "env_id" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'whatsapp',
    "group_ref" TEXT NOT NULL,
    "group_id_enc" TEXT,
    "title_enc" TEXT,
    "creator_hash" TEXT,
    "creator_enc" TEXT,
    "creator_name_enc" TEXT,
    "member_count" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at_src" DATETIME,
    "updated_at_src" DATETIME,
    "dissolved_at" DATETIME,
    "captured_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "archived_group_members" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "archived_group_id" TEXT NOT NULL,
    "member_ref" TEXT NOT NULL,
    "account_enc" TEXT,
    "phone_enc" TEXT,
    "display_name_enc" TEXT,
    "role" TEXT,
    "is_admin" BOOLEAN NOT NULL DEFAULT false,
    "joined_at" DATETIME,
    "left_at" DATETIME,
    "captured_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "archived_group_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "operator_user_id" TEXT,
    "title_enc" TEXT,
    "member_count" INTEGER,
    "actor_hash" TEXT,
    "occurred_at" DATETIME NOT NULL,
    "captured_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "devices" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "name" TEXT,
    "platform" TEXT,
    "status" TEXT NOT NULL DEFAULT 'bound',
    "bound_by_user_id" TEXT,
    "bound_at" DATETIME,
    "last_seen_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "device_binding_tokens" (
    "token" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "name" TEXT,
    "platform" TEXT,
    "expires_at" DATETIME NOT NULL,
    "consumed_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "monitor_devices" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "machine_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "os" TEXT,
    "version" TEXT,
    "ip_address" TEXT,
    "agent_token_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'offline',
    "last_seen_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "app_control_version" TEXT,
    "app_control_rule_count" INTEGER,
    "app_control_applied_at" DATETIME,
    "app_control_engine" TEXT,
    "app_control_error" TEXT,
    "desktop_session_state" TEXT,
    "last_desktop_user_id" TEXT,
    "last_desktop_username" TEXT,
    "last_desktop_nickname" TEXT,
    "last_desktop_user_role" TEXT,
    "desktop_user_updated_at" DATETIME,
    "desktop_logged_out_at" DATETIME
);

-- CreateTable
CREATE TABLE "monitor_app_control_policies" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "version" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "rules_json" TEXT NOT NULL,
    "created_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "monitor_device_whitelist" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "software_id" TEXT,
    "name" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "monitor_device_whitelist_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "monitor_devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "monitor_commands" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "output" TEXT,
    "exit_code" INTEGER,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "monitor_commands_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "monitor_devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "monitor_software" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT,
    "install_path" TEXT,
    "publisher" TEXT,
    "source" TEXT,
    "process_ids" TEXT NOT NULL DEFAULT '[]',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "monitor_software_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "monitor_devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "monitor_files" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "device_id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "size" BIGINT NOT NULL DEFAULT 0,
    "modified_at" DATETIME,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "monitor_files_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "monitor_devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "device_activity_events" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "event_id" TEXT,
    "device_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "event_ts" DATETIME NOT NULL,
    "app_name" TEXT,
    "window_title" TEXT,
    "process_id" BIGINT,
    "detail" TEXT,
    "received_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "device_activity_events_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "monitor_devices" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "takeover_sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "target_user_id" TEXT NOT NULL,
    "by_user_id" TEXT NOT NULL,
    "env_id" TEXT,
    "wa_account_hash" TEXT,
    "conversation_ref" TEXT,
    "chat_type" TEXT,
    "wa_account_enc" TEXT,
    "conversation_id_enc" TEXT,
    "peer_name_enc" TEXT,
    "peer_account_enc" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "reason_code" TEXT,
    "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" DATETIME
);

-- CreateTable
CREATE TABLE "wa_live_presences" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "env_id" TEXT,
    "wa_account_hash" TEXT NOT NULL,
    "wa_account_enc" TEXT,
    "conversation_ref" TEXT NOT NULL,
    "conversation_id_enc" TEXT,
    "chat_type" TEXT NOT NULL DEFAULT 'direct',
    "peer_name_enc" TEXT,
    "peer_account_enc" TEXT,
    "last_seen_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "media_files" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "bucket_key" TEXT NOT NULL,
    "access_mode" TEXT NOT NULL DEFAULT 'presigned',
    "status" TEXT NOT NULL DEFAULT 'active',
    "uploaded_by" TEXT NOT NULL,
    "remark" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "partition_snapshot_files" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "partition_random_key" TEXT NOT NULL,
    "file_url" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'wa',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "tts_api_keys" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'elevenlabs',
    "name" TEXT NOT NULL,
    "encrypted_api_key" TEXT NOT NULL,
    "masked_api_key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "created_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "tts_voice_clones" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "api_key_id" TEXT NOT NULL,
    "template_id" TEXT,
    "voice_name" TEXT NOT NULL,
    "elevenlabs_voice_id" TEXT,
    "language" TEXT NOT NULL DEFAULT 'zh',
    "status" TEXT NOT NULL,
    "error_message" TEXT,
    "sample_count" INTEGER NOT NULL DEFAULT 0,
    "consent_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "tts_voice_clones_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "tts_api_keys" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "tts_voice_clones_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "tts_templates" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "template_name" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'elevenlabs',
    "api_key_id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "voice_id" TEXT NOT NULL,
    "voice_name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "stability" REAL NOT NULL DEFAULT 0.5,
    "similarity_boost" REAL NOT NULL DEFAULT 0.75,
    "style" REAL NOT NULL DEFAULT 0,
    "speed" REAL NOT NULL DEFAULT 1,
    "output_format" TEXT NOT NULL DEFAULT 'mp3_44100_128',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_voice_clone" BOOLEAN NOT NULL DEFAULT false,
    "owner_account_id" TEXT,
    "remark" TEXT,
    "created_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "tts_templates_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "tts_api_keys" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "tts_template_accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "template_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "account_role" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "tts_template_accounts_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "tts_generate_logs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "api_key_id" TEXT,
    "account_id" TEXT NOT NULL,
    "chat_id" TEXT,
    "text_hash" TEXT NOT NULL,
    "char_count" INTEGER,
    "language" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "voice_id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "audio_url" TEXT,
    "duration" REAL,
    "file_size" INTEGER,
    "status" TEXT NOT NULL,
    "error_message" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "tts_generate_logs_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tts_generate_logs_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "tts_api_keys" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "speech_tasks" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "task_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "account_env_id" TEXT,
    "source_language" TEXT NOT NULL,
    "target_language" TEXT NOT NULL,
    "original_file_url" TEXT NOT NULL,
    "original_object_key" TEXT NOT NULL,
    "normalized_file_url" TEXT,
    "normalized_object_key" TEXT,
    "duration_ms" BIGINT NOT NULL DEFAULT 0,
    "file_size" BIGINT NOT NULL DEFAULT 0,
    "segment_count" INTEGER NOT NULL DEFAULT 0,
    "completed_segment_count" INTEGER NOT NULL DEFAULT 0,
    "recognized_segment_count" INTEGER NOT NULL DEFAULT 0,
    "translated_segment_count" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "cancel_requested" BOOLEAN NOT NULL DEFAULT false,
    "recognized_text" TEXT,
    "translated_text" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "started_at" DATETIME,
    "completed_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "speech_segments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "task_id" TEXT NOT NULL,
    "segment_id" TEXT NOT NULL,
    "segment_index" INTEGER NOT NULL,
    "start_ms" BIGINT NOT NULL,
    "end_ms" BIGINT NOT NULL,
    "duration_ms" BIGINT NOT NULL,
    "file_url" TEXT,
    "object_key" TEXT,
    "local_path" TEXT,
    "raw_source_text" TEXT,
    "source_text" TEXT,
    "translated_text" TEXT,
    "recognition_confidence" REAL,
    "status" TEXT NOT NULL,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "error_message" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "speech_segments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "speech_tasks" ("task_id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "speech_task_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "event_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "sequence" BIGINT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "speech_task_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "speech_tasks" ("task_id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ix_user_tenant_emailhash" ON "users"("tenant_id", "email_hash");

-- CreateIndex
CREATE INDEX "ix_user_tenant_role" ON "users"("tenant_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "uq_user_tenant_username" ON "users"("tenant_id", "username");

-- CreateIndex
CREATE INDEX "ix_refresh_user" ON "refresh_tokens"("user_id");

-- CreateIndex
CREATE INDEX "ix_refresh_tokenhash" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "uq_permission_role_capability" ON "permissions"("role", "capability");

-- CreateIndex
CREATE INDEX "ix_session_env_group_user" ON "session_env_groups"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_envs_protocol_code_hash_key" ON "account_envs"("protocol_code_hash");

-- CreateIndex
CREATE INDEX "ix_env_tenant" ON "account_envs"("tenant_id");

-- CreateIndex
CREATE INDEX "ix_env_group" ON "account_envs"("group_id");

-- CreateIndex
CREATE INDEX "ix_env_owner" ON "account_envs"("owner_user_id");

-- CreateIndex
CREATE INDEX "ix_env_assignee" ON "account_envs"("assigned_user_id");

-- CreateIndex
CREATE INDEX "ix_account_envs_partition_random_key" ON "account_envs"("partition_random_key");

-- CreateIndex
CREATE INDEX "ix_account_envs_tenant_partition_random_key" ON "account_envs"("tenant_id", "partition_random_key");

-- CreateIndex
CREATE UNIQUE INDEX "protocol_env_registries_protocol_code_hash_key" ON "protocol_env_registries"("protocol_code_hash");

-- CreateIndex
CREATE INDEX "ix_protocol_env_registry_owner" ON "protocol_env_registries"("tenant_id", "owner_user_id");

-- CreateIndex
CREATE INDEX "ix_protocol_account_tenant_status" ON "protocol_accounts"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_protocol_account_phone" ON "protocol_accounts"("tenant_id", "phone_hash");

-- CreateIndex
CREATE INDEX "ix_audit_tenant_created" ON "audit_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_audit_user_created" ON "audit_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_audit_action" ON "audit_logs"("action_type");

-- CreateIndex
CREATE INDEX "ix_client_crash_tenant_received" ON "client_crash_reports"("tenant_id", "received_at");

-- CreateIndex
CREATE INDEX "ix_client_crash_user_received" ON "client_crash_reports"("user_id", "received_at");

-- CreateIndex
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
CREATE INDEX "dlp_session_locks_tenant_id_status_locked_at_idx" ON "dlp_session_locks"("tenant_id", "status", "locked_at");

-- CreateIndex
CREATE INDEX "dlp_session_locks_tenant_id_user_id_status_idx" ON "dlp_session_locks"("tenant_id", "user_id", "status");

-- CreateIndex
CREATE INDEX "dlp_session_locks_tenant_id_dedup_key_idx" ON "dlp_session_locks"("tenant_id", "dedup_key");

-- CreateIndex
CREATE INDEX "ix_dlp_recent_exclusion_scope" ON "dlp_recent_exclusions"("tenant_id", "user_id", "account_env_id", "platform", "conversation_hash");

-- CreateIndex
CREATE UNIQUE INDEX "uq_dlp_recent_exclusion" ON "dlp_recent_exclusions"("tenant_id", "user_id", "account_env_id", "platform", "conversation_hash", "message_id");

-- CreateIndex
CREATE INDEX "ix_translation_setting_tenant_enabled" ON "translation_settings"("tenant_id", "enabled");

-- CreateIndex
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

-- CreateIndex
CREATE INDEX "ix_im_conv_list" ON "im_conversations"("tenant_id", "type", "last_msg_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_im_pair" ON "im_conversations"("tenant_id", "pair_key");

-- CreateIndex
CREATE INDEX "ix_im_member_user" ON "im_memberships"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_im_member" ON "im_memberships"("conversation_id", "user_id");

-- CreateIndex
CREATE INDEX "ix_im_msg_conv_time" ON "im_messages"("conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_im_msg_client" ON "im_messages"("conversation_id", "client_msg_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_im_msg_rev" ON "im_message_revisions"("message_id", "revision");

-- CreateIndex
CREATE INDEX "ix_presence" ON "user_presence"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "ix_customer_assignee" ON "customers"("tenant_id", "assigned_user_id");

-- CreateIndex
CREATE INDEX "ix_customer_source" ON "customers"("tenant_id", "source");

-- CreateIndex
CREATE UNIQUE INDEX "uq_customer_ref" ON "customers"("tenant_id", "platform", "external_ref_hash");

-- CreateIndex
CREATE INDEX "ix_customer_profile_platform" ON "customer_profiles"("tenant_id", "platform");

-- CreateIndex
CREATE INDEX "ix_customer_profile_env" ON "customer_profiles"("tenant_id", "env_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_customer_profile_conv" ON "customer_profiles"("tenant_id", "env_id", "platform", "conversation_ref");

-- CreateIndex
CREATE INDEX "ix_release_platform" ON "app_releases"("platform", "status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_release_ver" ON "app_releases"("platform", "channel", "version");

-- CreateIndex
CREATE INDEX "ix_release_artifact_platform" ON "release_artifacts"("platform", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ix_archive_env" ON "archived_messages"("tenant_id", "env_id", "captured_at");

-- CreateIndex
CREATE INDEX "ix_archive_operator" ON "archived_messages"("tenant_id", "operator_user_id", "captured_at");

-- CreateIndex
CREATE INDEX "ix_archive_conv" ON "archived_messages"("tenant_id", "conversation_ref");

-- CreateIndex
CREATE INDEX "ix_archive_chattype" ON "archived_messages"("tenant_id", "chat_type");

-- CreateIndex
CREATE UNIQUE INDEX "uq_archive_fingerprint" ON "archived_messages"("tenant_id", "fingerprint");

-- CreateIndex
CREATE INDEX "ix_revision_msg" ON "archived_message_revisions"("tenant_id", "message_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_revision_msg_rev" ON "archived_message_revisions"("message_id", "revision");

-- CreateIndex
CREATE INDEX "ix_group_status" ON "archived_groups"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "ix_group_env" ON "archived_groups"("tenant_id", "env_id");

-- CreateIndex
CREATE INDEX "ix_group_operator" ON "archived_groups"("tenant_id", "operator_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_group_ref" ON "archived_groups"("tenant_id", "group_ref");

-- CreateIndex
CREATE INDEX "ix_group_member_group" ON "archived_group_members"("tenant_id", "archived_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_group_member_ref" ON "archived_group_members"("archived_group_id", "member_ref");

-- CreateIndex
CREATE INDEX "ix_group_event" ON "archived_group_events"("tenant_id", "group_id", "occurred_at");

-- CreateIndex
CREATE INDEX "ix_device_user" ON "devices"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_device_fp" ON "devices"("tenant_id", "fingerprint");

-- CreateIndex
CREATE INDEX "ix_bindtoken_exp" ON "device_binding_tokens"("tenant_id", "expires_at");

-- CreateIndex
CREATE INDEX "ix_monitor_device_tenant_status" ON "monitor_devices"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_monitor_device_machine" ON "monitor_devices"("tenant_id", "machine_id");

-- CreateIndex
CREATE INDEX "ix_monitor_app_control_policy_tenant_enabled" ON "monitor_app_control_policies"("tenant_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "uq_monitor_app_control_policy_name" ON "monitor_app_control_policies"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "ix_monitor_device_whitelist_device" ON "monitor_device_whitelist"("device_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_monitor_device_whitelist_path" ON "monitor_device_whitelist"("device_id", "path");

-- CreateIndex
CREATE INDEX "ix_monitor_command_tenant_created" ON "monitor_commands"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_monitor_command_device_status" ON "monitor_commands"("device_id", "status");

-- CreateIndex
CREATE INDEX "ix_monitor_software_device_name" ON "monitor_software"("device_id", "name");

-- CreateIndex
CREATE INDEX "ix_monitor_software_device_created" ON "monitor_software"("device_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_monitor_file_device_kind" ON "monitor_files"("device_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "uq_monitor_file_device_path" ON "monitor_files"("device_id", "path");

-- CreateIndex
CREATE UNIQUE INDEX "uq_activity_event_id" ON "device_activity_events"("event_id");

-- CreateIndex
CREATE INDEX "idx_activity_device_ts" ON "device_activity_events"("device_id", "event_ts");

-- CreateIndex
CREATE INDEX "idx_activity_tenant_ts" ON "device_activity_events"("tenant_id", "event_ts");

-- CreateIndex
CREATE INDEX "idx_activity_received_at" ON "device_activity_events"("received_at");

-- CreateIndex
CREATE INDEX "ix_takeover_target" ON "takeover_sessions"("tenant_id", "target_user_id", "status");

-- CreateIndex
CREATE INDEX "ix_takeover_chat" ON "takeover_sessions"("tenant_id", "wa_account_hash", "conversation_ref", "status");

-- CreateIndex
CREATE INDEX "ix_wa_live_user" ON "wa_live_presences"("tenant_id", "user_id", "last_seen_at");

-- CreateIndex
CREATE INDEX "ix_wa_live_seen" ON "wa_live_presences"("tenant_id", "last_seen_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_wa_live_presence" ON "wa_live_presences"("tenant_id", "user_id", "wa_account_hash", "conversation_ref");

-- CreateIndex
CREATE INDEX "ix_media_tenant_type_status" ON "media_files"("tenant_id", "type", "status");

-- CreateIndex
CREATE INDEX "ix_media_tenant_created" ON "media_files"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "partition_snapshot_files_partition_random_key_key" ON "partition_snapshot_files"("partition_random_key");

-- CreateIndex
CREATE INDEX "ix_partition_snapshot_files_platform" ON "partition_snapshot_files"("platform");

-- CreateIndex
CREATE INDEX "ix_partition_snapshot_files_updated_at" ON "partition_snapshot_files"("updated_at");

-- CreateIndex
CREATE INDEX "ix_tts_api_key_tenant_enabled" ON "tts_api_keys"("tenant_id", "enabled");

-- CreateIndex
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

-- CreateIndex
CREATE UNIQUE INDEX "uq_tts_template_account" ON "tts_template_accounts"("template_id", "account_id");

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_tenant_created" ON "tts_generate_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_account_created" ON "tts_generate_logs"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_api_key_created" ON "tts_generate_logs"("api_key_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "speech_tasks_task_id_key" ON "speech_tasks"("task_id");

-- CreateIndex
CREATE INDEX "idx_speech_tasks_message_id" ON "speech_tasks"("message_id");

-- CreateIndex
CREATE INDEX "idx_speech_tasks_conversation_id" ON "speech_tasks"("conversation_id");

-- CreateIndex
CREATE INDEX "idx_speech_tasks_user_id" ON "speech_tasks"("user_id");

-- CreateIndex
CREATE INDEX "idx_speech_tasks_tenant_status" ON "speech_tasks"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "speech_segments_segment_id_key" ON "speech_segments"("segment_id");

-- CreateIndex
CREATE INDEX "idx_speech_segments_task_id" ON "speech_segments"("task_id");

-- CreateIndex
CREATE INDEX "idx_speech_segments_status" ON "speech_segments"("status");

-- CreateIndex
CREATE UNIQUE INDEX "uk_task_segment_index" ON "speech_segments"("task_id", "segment_index");

-- CreateIndex
CREATE UNIQUE INDEX "speech_task_events_event_id_key" ON "speech_task_events"("event_id");

-- CreateIndex
CREATE INDEX "idx_speech_event_task_id" ON "speech_task_events"("task_id");

-- CreateIndex
CREATE UNIQUE INDEX "uk_task_sequence" ON "speech_task_events"("task_id", "sequence");

