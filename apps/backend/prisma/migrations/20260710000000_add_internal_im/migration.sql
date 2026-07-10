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

-- CreateIndex
CREATE UNIQUE INDEX "uq_im_pair" ON "im_conversations"("tenant_id", "pair_key");
CREATE INDEX "ix_im_conv_list" ON "im_conversations"("tenant_id", "type", "last_msg_at");
CREATE UNIQUE INDEX "uq_im_member" ON "im_memberships"("conversation_id", "user_id");
CREATE INDEX "ix_im_member_user" ON "im_memberships"("tenant_id", "user_id");
CREATE UNIQUE INDEX "uq_im_msg_client" ON "im_messages"("conversation_id", "client_msg_id");
CREATE INDEX "ix_im_msg_conv_time" ON "im_messages"("conversation_id", "created_at");
CREATE UNIQUE INDEX "uq_im_msg_rev" ON "im_message_revisions"("message_id", "revision");
CREATE INDEX "ix_presence" ON "user_presence"("tenant_id", "status");
