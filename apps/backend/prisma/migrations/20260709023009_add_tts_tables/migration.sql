-- CreateTable
CREATE TABLE "tts_api_keys" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'elevenlabs',
    "name" TEXT NOT NULL,
    "encrypted_api_key" TEXT NOT NULL,
    "masked_api_key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "created_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "tts_templates" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "template_name" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'elevenlabs',
    "api_key_id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "voice_id" TEXT NOT NULL,
    "voice_name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "stability" REAL NOT NULL DEFAULT 0.5,
    "similarity_boost" REAL NOT NULL DEFAULT 0.75,
    "style" REAL NOT NULL DEFAULT 0,
    "speed" REAL NOT NULL DEFAULT 1,
    "output_format" TEXT NOT NULL DEFAULT 'mp3_44100_128',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "created_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "tts_templates_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "tts_api_keys" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "tts_template_accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "template_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "account_role" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "tts_template_accounts_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "tts_generate_logs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "chat_id" TEXT,
    "text_hash" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "voice_id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "audio_url" TEXT,
    "duration" REAL,
    "file_size" INTEGER,
    "status" TEXT NOT NULL,
    "error_message" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "tts_generate_logs_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "tts_templates" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ix_tts_api_key_tenant_enabled" ON "tts_api_keys"("tenant_id", "enabled");

-- CreateIndex
CREATE INDEX "ix_tts_template_tenant_enabled" ON "tts_templates"("tenant_id", "enabled");

-- CreateIndex
CREATE INDEX "ix_tts_template_api_key" ON "tts_templates"("api_key_id");

-- CreateIndex
CREATE INDEX "ix_tts_template_account_user" ON "tts_template_accounts"("account_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "uq_tts_template_account" ON "tts_template_accounts"("template_id", "account_id");

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_tenant_created" ON "tts_generate_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_tts_generate_log_account_created" ON "tts_generate_logs"("account_id", "created_at");
