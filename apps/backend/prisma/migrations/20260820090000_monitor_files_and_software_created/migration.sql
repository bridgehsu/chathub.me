-- AlterTable
ALTER TABLE "monitor_software" ADD COLUMN IF NOT EXISTS "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE IF NOT EXISTS "monitor_files" (
  "id" TEXT NOT NULL,
  "device_id" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "size" BIGINT NOT NULL DEFAULT 0,
  "modified_at" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "monitor_files_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_monitor_file_device_path" ON "monitor_files"("device_id", "path");
CREATE INDEX IF NOT EXISTS "ix_monitor_file_device_kind" ON "monitor_files"("device_id", "kind");
CREATE INDEX IF NOT EXISTS "ix_monitor_software_device_created" ON "monitor_software"("device_id", "created_at");

DO $$ BEGIN
  ALTER TABLE "monitor_files" ADD CONSTRAINT "monitor_files_device_id_fkey"
    FOREIGN KEY ("device_id") REFERENCES "monitor_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
