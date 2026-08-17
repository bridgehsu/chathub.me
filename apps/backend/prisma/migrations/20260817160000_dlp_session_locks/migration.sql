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

CREATE INDEX "dlp_session_locks_tenant_id_status_locked_at_idx" ON "dlp_session_locks"("tenant_id", "status", "locked_at");
CREATE INDEX "dlp_session_locks_tenant_id_user_id_status_idx" ON "dlp_session_locks"("tenant_id", "user_id", "status");
CREATE INDEX "dlp_session_locks_tenant_id_dedup_key_idx" ON "dlp_session_locks"("tenant_id", "dedup_key");
