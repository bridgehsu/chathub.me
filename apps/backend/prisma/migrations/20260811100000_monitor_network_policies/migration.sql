-- 平台侧网络管控策略与设备执行状态。
CREATE TABLE "monitor_network_policies" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "version" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "rules_json" TEXT NOT NULL,
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "monitor_network_policies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_monitor_network_policy_name" ON "monitor_network_policies"("tenant_id", "name");
CREATE INDEX "ix_monitor_network_policy_tenant_enabled" ON "monitor_network_policies"("tenant_id", "enabled");
ALTER TABLE "monitor_devices" ADD COLUMN "network_policy_version" TEXT;
ALTER TABLE "monitor_devices" ADD COLUMN "network_policy_rule_count" INTEGER;
ALTER TABLE "monitor_devices" ADD COLUMN "network_policy_applied_at" TIMESTAMP(3);
ALTER TABLE "monitor_devices" ADD COLUMN "network_policy_error" TEXT;
