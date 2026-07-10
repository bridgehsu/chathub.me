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
CREATE TABLE "assignment_state" (
    "tenant_id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "cursor" INTEGER NOT NULL DEFAULT 0,
    "updated_at" DATETIME NOT NULL,
    PRIMARY KEY ("tenant_id", "scope_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_customer_ref" ON "customers"("tenant_id", "platform", "external_ref_hash");
CREATE INDEX "ix_customer_assignee" ON "customers"("tenant_id", "assigned_user_id");
CREATE INDEX "ix_customer_source" ON "customers"("tenant_id", "source");
