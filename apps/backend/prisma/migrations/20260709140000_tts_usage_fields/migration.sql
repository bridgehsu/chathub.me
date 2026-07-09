-- AlterTable
ALTER TABLE "tts_generate_logs" ADD COLUMN "api_key_id" TEXT;
ALTER TABLE "tts_generate_logs" ADD COLUMN "char_count" INTEGER;

-- Backfill api_key_id from template
UPDATE "tts_generate_logs"
SET "api_key_id" = (
  SELECT "api_key_id" FROM "tts_templates" WHERE "tts_templates"."id" = "tts_generate_logs"."template_id"
)
WHERE "api_key_id" IS NULL;

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_api_key_created" ON "tts_generate_logs"("api_key_id", "created_at");
