CREATE TABLE IF NOT EXISTS "monitor_devices" (
  "id" TEXT NOT NULL, "tenant_id" TEXT NOT NULL, "machine_id" TEXT NOT NULL,
  "name" TEXT NOT NULL, "os" TEXT, "version" TEXT, "ip_address" TEXT,
  "agent_token_hash" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'offline',
  "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "monitor_devices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_monitor_device_machine" ON "monitor_devices"("tenant_id", "machine_id");
CREATE INDEX IF NOT EXISTS "ix_monitor_device_tenant_status" ON "monitor_devices"("tenant_id", "status");

CREATE TABLE IF NOT EXISTS "monitor_commands" (
  "id" TEXT NOT NULL, "tenant_id" TEXT NOT NULL, "device_id" TEXT NOT NULL,
  "command" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending', "output" TEXT,
  "exit_code" INTEGER, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "monitor_commands_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "monitor_commands_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "monitor_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ix_monitor_command_tenant_created" ON "monitor_commands"("tenant_id", "created_at");
CREATE INDEX IF NOT EXISTS "ix_monitor_command_device_status" ON "monitor_commands"("device_id", "status");

CREATE TABLE IF NOT EXISTS "monitor_software" (
  "id" TEXT NOT NULL, "device_id" TEXT NOT NULL, "name" TEXT NOT NULL, "version" TEXT,
  "install_path" TEXT, "publisher" TEXT, "source" TEXT, "process_ids" TEXT NOT NULL DEFAULT '[]',
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "monitor_software_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "monitor_software_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "monitor_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ix_monitor_software_device_name" ON "monitor_software"("device_id", "name");
