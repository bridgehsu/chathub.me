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

CREATE UNIQUE INDEX "uq_customer_profile_conv" ON "customer_profiles"("tenant_id", "env_id", "platform", "conversation_ref");
CREATE INDEX "ix_customer_profile_platform" ON "customer_profiles"("tenant_id", "platform");
CREATE INDEX "ix_customer_profile_env" ON "customer_profiles"("tenant_id", "env_id");
