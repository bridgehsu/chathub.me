-- 桌面端会话环境分组 + account_envs.group_id
CREATE TABLE IF NOT EXISTS "session_env_groups" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "session_env_groups_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ix_session_env_group_user" ON "session_env_groups"("tenant_id", "user_id");

ALTER TABLE "session_env_groups"
  ADD CONSTRAINT "session_env_groups_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "session_env_groups"
  ADD CONSTRAINT "session_env_groups_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "account_envs" ADD COLUMN IF NOT EXISTS "group_id" TEXT;

CREATE INDEX IF NOT EXISTS "ix_env_group" ON "account_envs"("group_id");

ALTER TABLE "account_envs"
  ADD CONSTRAINT "account_envs_group_id_fkey"
  FOREIGN KEY ("group_id") REFERENCES "session_env_groups"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
