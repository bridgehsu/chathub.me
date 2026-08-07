-- 协议号（partition_random_key）标识云端环境，允许多个 account_envs 共用同一码（跨设备恢复）。
-- 唯一性保留在 partition_snapshot_files.partition_random_key。
DROP INDEX IF EXISTS "uq_account_envs_tenant_partition_random_key";
