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

-- CreateIndex
CREATE UNIQUE INDEX "uq_group_ref" ON "archived_groups"("tenant_id", "group_ref");
CREATE INDEX "ix_group_status" ON "archived_groups"("tenant_id", "status");
CREATE INDEX "ix_group_env" ON "archived_groups"("tenant_id", "env_id");
CREATE INDEX "ix_group_operator" ON "archived_groups"("tenant_id", "operator_user_id");
CREATE INDEX "ix_group_event" ON "archived_group_events"("tenant_id", "group_id", "occurred_at");
