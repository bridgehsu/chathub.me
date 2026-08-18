-- v3：去掉网络拦截，改为 AppLocker 应用启动拦截。
DROP TABLE IF EXISTS "monitor_network_policies";

ALTER TABLE "monitor_devices" DROP COLUMN IF EXISTS "network_policy_version";
ALTER TABLE "monitor_devices" DROP COLUMN IF EXISTS "network_policy_rule_count";
ALTER TABLE "monitor_devices" DROP COLUMN IF EXISTS "network_policy_applied_at";
ALTER TABLE "monitor_devices" DROP COLUMN IF EXISTS "network_policy_error";

ALTER TABLE "monitor_devices" ADD COLUMN "app_control_version" TEXT;
ALTER TABLE "monitor_devices" ADD COLUMN "app_control_rule_count" INTEGER;
ALTER TABLE "monitor_devices" ADD COLUMN "app_control_applied_at" TIMESTAMP(3);
ALTER TABLE "monitor_devices" ADD COLUMN "app_control_error" TEXT;

CREATE TABLE "monitor_app_control_policies" (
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
  CONSTRAINT "monitor_app_control_policies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_monitor_app_control_policy_name" ON "monitor_app_control_policies"("tenant_id", "name");
CREATE INDEX "ix_monitor_app_control_policy_tenant_enabled" ON "monitor_app_control_policies"("tenant_id", "enabled");
