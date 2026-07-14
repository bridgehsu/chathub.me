-- IM 消息附件字段（MinIO）
ALTER TABLE "im_messages" ADD COLUMN IF NOT EXISTS "storage_key" TEXT;
ALTER TABLE "im_messages" ADD COLUMN IF NOT EXISTS "file_name" TEXT;
ALTER TABLE "im_messages" ADD COLUMN IF NOT EXISTS "mime_type" TEXT;
ALTER TABLE "im_messages" ADD COLUMN IF NOT EXISTS "file_size" INTEGER;
