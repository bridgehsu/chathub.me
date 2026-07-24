ALTER TABLE "archived_messages"
  ADD COLUMN IF NOT EXISTS "pre_send_body_enc" TEXT;
