-- 长语音分段识别 + SSE 流式翻译
CREATE TABLE "speech_tasks" (
    "id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "account_env_id" TEXT,
    "source_language" TEXT NOT NULL,
    "target_language" TEXT NOT NULL,
    "original_file_url" TEXT NOT NULL,
    "original_object_key" TEXT NOT NULL,
    "normalized_file_url" TEXT,
    "normalized_object_key" TEXT,
    "duration_ms" BIGINT NOT NULL DEFAULT 0,
    "file_size" BIGINT NOT NULL DEFAULT 0,
    "segment_count" INTEGER NOT NULL DEFAULT 0,
    "completed_segment_count" INTEGER NOT NULL DEFAULT 0,
    "recognized_segment_count" INTEGER NOT NULL DEFAULT 0,
    "translated_segment_count" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "cancel_requested" BOOLEAN NOT NULL DEFAULT false,
    "recognized_text" TEXT,
    "translated_text" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "speech_tasks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "speech_tasks_task_id_key" ON "speech_tasks"("task_id");
CREATE INDEX "idx_speech_tasks_message_id" ON "speech_tasks"("message_id");
CREATE INDEX "idx_speech_tasks_conversation_id" ON "speech_tasks"("conversation_id");
CREATE INDEX "idx_speech_tasks_user_id" ON "speech_tasks"("user_id");
CREATE INDEX "idx_speech_tasks_tenant_status" ON "speech_tasks"("tenant_id", "status");

CREATE TABLE "speech_segments" (
    "id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "segment_id" TEXT NOT NULL,
    "segment_index" INTEGER NOT NULL,
    "start_ms" BIGINT NOT NULL,
    "end_ms" BIGINT NOT NULL,
    "duration_ms" BIGINT NOT NULL,
    "file_url" TEXT,
    "object_key" TEXT,
    "local_path" TEXT,
    "raw_source_text" TEXT,
    "source_text" TEXT,
    "translated_text" TEXT,
    "recognition_confidence" DECIMAL(6,5),
    "status" TEXT NOT NULL,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "speech_segments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "speech_segments_segment_id_key" ON "speech_segments"("segment_id");
CREATE UNIQUE INDEX "uk_task_segment_index" ON "speech_segments"("task_id", "segment_index");
CREATE INDEX "idx_speech_segments_task_id" ON "speech_segments"("task_id");
CREATE INDEX "idx_speech_segments_status" ON "speech_segments"("status");

CREATE TABLE "speech_task_events" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "sequence" BIGINT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "speech_task_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "speech_task_events_event_id_key" ON "speech_task_events"("event_id");
CREATE UNIQUE INDEX "uk_task_sequence" ON "speech_task_events"("task_id", "sequence");
CREATE INDEX "idx_speech_event_task_id" ON "speech_task_events"("task_id");

ALTER TABLE "speech_segments" ADD CONSTRAINT "speech_segments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "speech_tasks"("task_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "speech_task_events" ADD CONSTRAINT "speech_task_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "speech_tasks"("task_id") ON DELETE CASCADE ON UPDATE CASCADE;
