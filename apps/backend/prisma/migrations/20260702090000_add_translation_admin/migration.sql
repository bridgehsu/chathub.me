-- MVP5.5 Translation Admin Configuration, Usage Metering & Quota Alerts.
-- Metadata-only: no raw/redacted/translated text columns are created.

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

CREATE UNIQUE INDEX "uq_translation_setting_tenant_provider" ON "translation_settings"("tenant_id", "provider");
CREATE INDEX "ix_translation_setting_tenant_enabled" ON "translation_settings"("tenant_id", "enabled");
CREATE INDEX "ix_translation_usage_tenant_created" ON "translation_usage"("tenant_id", "created_at");
CREATE INDEX "ix_translation_usage_tenant_provider_created" ON "translation_usage"("tenant_id", "provider", "created_at");
CREATE INDEX "ix_translation_usage_user_created" ON "translation_usage"("user_id", "created_at");
CREATE INDEX "ix_translation_quota_alert_tenant_status_created" ON "translation_quota_alerts"("tenant_id", "status", "created_at");
CREATE INDEX "ix_translation_quota_alert_tenant_provider_type" ON "translation_quota_alerts"("tenant_id", "provider", "quota_type");
