-- 会话级接管 + WA 实时 Presence
ALTER TABLE "takeover_sessions" ADD COLUMN IF NOT EXISTS "wa_account_hash" TEXT;
ALTER TABLE "takeover_sessions" ADD COLUMN IF NOT EXISTS "conversation_ref" TEXT;
ALTER TABLE "takeover_sessions" ADD COLUMN IF NOT EXISTS "chat_type" TEXT;

-- 旧整账号接管废弃：释放无会话键的 active 行
UPDATE "takeover_sessions"
SET "status" = 'released', "released_at" = NOW()
WHERE "status" = 'active'
  AND ("wa_account_hash" IS NULL OR "conversation_ref" IS NULL);

CREATE INDEX IF NOT EXISTS "ix_takeover_chat"
  ON "takeover_sessions"("tenant_id", "wa_account_hash", "conversation_ref", "status");

CREATE TABLE IF NOT EXISTS "wa_live_presences" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "env_id" TEXT,
    "wa_account_hash" TEXT NOT NULL,
    "wa_account_enc" TEXT,
    "conversation_ref" TEXT NOT NULL,
    "chat_type" TEXT NOT NULL DEFAULT 'direct',
    "peer_name_enc" TEXT,
    "peer_account_enc" TEXT,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_live_presences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_wa_live_presence"
  ON "wa_live_presences"("tenant_id", "user_id", "wa_account_hash", "conversation_ref");

CREATE INDEX IF NOT EXISTS "ix_wa_live_user"
  ON "wa_live_presences"("tenant_id", "user_id", "last_seen_at");

CREATE INDEX IF NOT EXISTS "ix_wa_live_seen"
  ON "wa_live_presences"("tenant_id", "last_seen_at");
