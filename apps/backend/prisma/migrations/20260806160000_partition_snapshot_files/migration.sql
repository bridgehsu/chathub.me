CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS "partition_snapshot_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "partition_random_key" VARCHAR(32) NOT NULL,
    "file_url" VARCHAR(2048) NOT NULL,

    CONSTRAINT "partition_snapshot_files_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "partition_snapshot_files_partition_random_key_key"
    ON "partition_snapshot_files"("partition_random_key");
