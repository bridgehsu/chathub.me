-- 最近10条解锁豁免：出站消息 id（跨设备；无聊天原文）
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

CREATE UNIQUE INDEX "uq_dlp_recent_exclusion" ON "dlp_recent_exclusions"("tenant_id", "user_id", "account_env_id", "platform", "conversation_hash", "message_id");
CREATE INDEX "ix_dlp_recent_exclusion_scope" ON "dlp_recent_exclusions"("tenant_id", "user_id", "account_env_id", "platform", "conversation_hash");
