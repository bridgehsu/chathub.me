-- partition_snapshot_files：平台类型 wa|tg + 创建/更新时间
-- 唯一约束仍仅 partition_random_key

ALTER TABLE "partition_snapshot_files"
  ADD COLUMN IF NOT EXISTS "platform" VARCHAR(32) NOT NULL DEFAULT 'wa',
  ADD COLUMN IF NOT EXISTS "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS "ix_partition_snapshot_files_platform"
  ON "partition_snapshot_files" ("platform");

CREATE INDEX IF NOT EXISTS "ix_partition_snapshot_files_updated_at"
  ON "partition_snapshot_files" ("updated_at");
