-- 终端行为事件流：agent 上报的 app_focus / process_start / process_stop / user_idle / user_active。
-- 时间序列表，只增不改；量级远大于 monitor_software（每 10s 级采集），依赖 received_at 兜底客户端时钟漂移。
CREATE TABLE "device_activity_events" (
    "id" BIGSERIAL NOT NULL,
    "event_id" UUID,
    "device_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "event_ts" TIMESTAMPTZ(3) NOT NULL,
    "app_name" TEXT,
    "window_title" TEXT,
    "process_id" BIGINT,
    "detail" JSONB,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_activity_events_pkey" PRIMARY KEY ("id")
);

-- 幂等（精确一次入库）只靠这一个唯一索引：高写入表每多一个唯一索引就多一份写成本。
-- agent 未带 event_id 时，由服务端按事件内容派生一个稳定 UUID 写进本列，故重传同样不会产生重复行。
CREATE UNIQUE INDEX "uq_activity_event_id" ON "device_activity_events"("event_id");
CREATE INDEX "idx_activity_device_ts" ON "device_activity_events"("device_id", "event_ts");
CREATE INDEX "idx_activity_tenant_ts" ON "device_activity_events"("tenant_id", "event_ts");
-- 保留期清理按 received_at 判定（客户端时钟不可信），故单独建索引。
CREATE INDEX "idx_activity_received_at" ON "device_activity_events"("received_at");

ALTER TABLE "device_activity_events" ADD CONSTRAINT "device_activity_events_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "monitor_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMENT ON TABLE "device_activity_events" IS '终端行为事件流（agent 采集的应用焦点/进程启停/空闲状态），时间序列只增不改';
COMMENT ON COLUMN "device_activity_events"."event_id" IS '幂等键：agent 生成的 UUID；未带时由服务端按事件内容派生';
COMMENT ON COLUMN "device_activity_events"."tenant_id" IS '由 monitor_devices 注册记录映射，不信任 agent 上报';
COMMENT ON COLUMN "device_activity_events"."event_ts" IS '客户端 Unix 毫秒转换，存在时钟漂移';
COMMENT ON COLUMN "device_activity_events"."received_at" IS '服务端接收时间；客户端时钟不可信时以此为准，保留期也按本列判定';
COMMENT ON COLUMN "device_activity_events"."detail" IS 'agent 自由结构，如 previous_app / previous_duration_secs';
