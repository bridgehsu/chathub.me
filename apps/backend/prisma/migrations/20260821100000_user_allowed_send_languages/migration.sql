-- AlterTable
ALTER TABLE "users" ADD COLUMN "allowed_send_languages" TEXT NOT NULL DEFAULT '["en"]';
