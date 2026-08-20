-- CreateTable
CREATE TABLE IF NOT EXISTS "monitor_device_whitelist" (
  "id" TEXT NOT NULL,
  "device_id" TEXT NOT NULL,
  "software_id" TEXT,
  "name" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "monitor_device_whitelist_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_monitor_device_whitelist_path"
  ON "monitor_device_whitelist"("device_id", "path");
CREATE INDEX IF NOT EXISTS "ix_monitor_device_whitelist_device"
  ON "monitor_device_whitelist"("device_id");

DO $$ BEGIN
  ALTER TABLE "monitor_device_whitelist" ADD CONSTRAINT "monitor_device_whitelist_device_id_fkey"
    FOREIGN KEY ("device_id") REFERENCES "monitor_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
