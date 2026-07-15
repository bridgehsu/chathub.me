-- 接管记录快照字段 + Presence 会话原文 id（供桌面遮罩匹配）
ALTER TABLE "takeover_sessions" ADD COLUMN IF NOT EXISTS "wa_account_enc" TEXT;
ALTER TABLE "takeover_sessions" ADD COLUMN IF NOT EXISTS "conversation_id_enc" TEXT;
ALTER TABLE "takeover_sessions" ADD COLUMN IF NOT EXISTS "peer_name_enc" TEXT;
ALTER TABLE "takeover_sessions" ADD COLUMN IF NOT EXISTS "peer_account_enc" TEXT;

ALTER TABLE "wa_live_presences" ADD COLUMN IF NOT EXISTS "conversation_id_enc" TEXT;
