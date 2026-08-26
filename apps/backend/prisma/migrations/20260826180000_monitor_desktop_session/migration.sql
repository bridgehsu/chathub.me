-- AlterTable: desktop 登录会话（Agent 心跳上报；登出仍保留 last user）
ALTER TABLE "monitor_devices" ADD COLUMN IF NOT EXISTS "desktop_session_state" TEXT;
ALTER TABLE "monitor_devices" ADD COLUMN IF NOT EXISTS "last_desktop_user_id" TEXT;
ALTER TABLE "monitor_devices" ADD COLUMN IF NOT EXISTS "last_desktop_username" TEXT;
ALTER TABLE "monitor_devices" ADD COLUMN IF NOT EXISTS "last_desktop_nickname" TEXT;
ALTER TABLE "monitor_devices" ADD COLUMN IF NOT EXISTS "last_desktop_user_role" TEXT;
ALTER TABLE "monitor_devices" ADD COLUMN IF NOT EXISTS "desktop_user_updated_at" TIMESTAMP(3);
ALTER TABLE "monitor_devices" ADD COLUMN IF NOT EXISTS "desktop_logged_out_at" TIMESTAMP(3);
