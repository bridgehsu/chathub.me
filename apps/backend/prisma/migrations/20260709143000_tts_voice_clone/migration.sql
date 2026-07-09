-- AlterTable
ALTER TABLE "tts_templates" ADD COLUMN "is_voice_clone" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tts_templates" ADD COLUMN "owner_account_id" TEXT;

-- CreateTable
CREATE TABLE "tts_voice_clones" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "api_key_id" TEXT NOT NULL,
    "template_id" TEXT,
    "voice_name" TEXT NOT NULL,
    "elevenlabs_voice_id" TEXT,
    "language" TEXT NOT NULL DEFAULT 'zh',
    "status" TEXT NOT NULL,
    "error_message" TEXT,
    "sample_count" INTEGER NOT NULL DEFAULT 0,
    "consent_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "tts_voice_clones_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "tts_api_keys" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "tts_voice_clones_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "tts_voice_clones_template_id_key" ON "tts_voice_clones"("template_id");
CREATE INDEX "ix_tts_voice_clone_account_created" ON "tts_voice_clones"("tenant_id", "account_id", "created_at");
CREATE INDEX "ix_tts_template_owner_account" ON "tts_templates"("owner_account_id");
