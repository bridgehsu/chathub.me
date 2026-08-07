-- account_envs：存 Electron partition 明文 32 位随机码
-- 与 partition_snapshot_files.partition_random_key 对齐（协议号 = 该 32 位码）
ALTER TABLE "account_envs"
  ADD COLUMN IF NOT EXISTS "partition_random_key" VARCHAR(32);

-- 同租户下同一明文码唯一；PostgreSQL UNIQUE 允许多行 partition_random_key IS NULL
CREATE UNIQUE INDEX IF NOT EXISTS "uq_account_envs_tenant_partition_random_key"
  ON "account_envs" ("tenant_id", "partition_random_key");

CREATE INDEX IF NOT EXISTS "ix_account_envs_partition_random_key"
  ON "account_envs" ("partition_random_key");
