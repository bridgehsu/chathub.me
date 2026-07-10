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

-- CreateIndex
CREATE UNIQUE INDEX "uq_archive_fingerprint" ON "archived_messages"("tenant_id", "fingerprint");
CREATE INDEX "ix_archive_env" ON "archived_messages"("tenant_id", "env_id", "captured_at");
CREATE INDEX "ix_archive_operator" ON "archived_messages"("tenant_id", "operator_user_id", "captured_at");
CREATE INDEX "ix_archive_conv" ON "archived_messages"("tenant_id", "conversation_ref");
CREATE INDEX "ix_archive_chattype" ON "archived_messages"("tenant_id", "chat_type");
CREATE UNIQUE INDEX "uq_revision_msg_rev" ON "archived_message_revisions"("message_id", "revision");
CREATE INDEX "ix_revision_msg" ON "archived_message_revisions"("tenant_id", "message_id");
