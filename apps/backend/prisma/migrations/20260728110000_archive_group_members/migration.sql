-- CreateTable
CREATE TABLE "archived_group_members" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "archived_group_id" TEXT NOT NULL,
    "member_ref" TEXT NOT NULL,
    "account_enc" TEXT,
    "phone_enc" TEXT,
    "display_name_enc" TEXT,
    "role" TEXT,
    "is_admin" BOOLEAN NOT NULL DEFAULT false,
    "joined_at" TIMESTAMP(3),
    "left_at" TIMESTAMP(3),
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "archived_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_group_member_group" ON "archived_group_members"("tenant_id", "archived_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_group_member_ref" ON "archived_group_members"("archived_group_id", "member_ref");
