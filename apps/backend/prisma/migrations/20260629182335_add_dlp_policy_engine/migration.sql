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
