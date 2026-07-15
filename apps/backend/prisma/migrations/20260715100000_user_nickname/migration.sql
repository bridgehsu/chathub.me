-- AlterTable: 子账号展示昵称（最多 8 字符，由应用层校验）
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "nickname" TEXT NOT NULL DEFAULT '';

COMMENT ON COLUMN "users"."nickname" IS '展示昵称（最多 8 字符）';
