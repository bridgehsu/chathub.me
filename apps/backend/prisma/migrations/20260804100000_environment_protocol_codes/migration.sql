-- 会话环境复制码：只保存 SHA-256 摘要，明文仅加密存放在环境 metadata 中。
ALTER TABLE "account_envs" ADD COLUMN IF NOT EXISTS "protocol_code_hash" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_account_env_protocol_code_hash"
  ON "account_envs"("protocol_code_hash");
