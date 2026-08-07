-- 协议号独立登记表：镜像/login-state 与 AccountEnv 解耦
CREATE TABLE IF NOT EXISTS "protocol_env_registries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "protocol_code_hash" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "snapshot_encrypted" TEXT,
    "login_state_encrypted" TEXT,
    "config_encrypted" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "protocol_env_registries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "protocol_env_registries_protocol_code_hash_key"
  ON "protocol_env_registries"("protocol_code_hash");

CREATE INDEX IF NOT EXISTS "ix_protocol_env_registry_owner"
  ON "protocol_env_registries"("tenant_id", "owner_user_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'protocol_env_registries_tenant_id_fkey'
  ) THEN
    ALTER TABLE "protocol_env_registries"
      ADD CONSTRAINT "protocol_env_registries_tenant_id_fkey"
      FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
