-- CreateTable
CREATE TABLE "translation_glossary_terms" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "source_term_hash" TEXT NOT NULL,
    "source_term_encrypted" TEXT NOT NULL,
    "target_term_encrypted" TEXT NOT NULL,
    "source_lang" TEXT NOT NULL,
    "target_lang" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'general',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "translation_protected_terms" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "term_hash" TEXT NOT NULL,
    "term_encrypted" TEXT NOT NULL,
    "match_type" TEXT NOT NULL DEFAULT 'exact',
    "category" TEXT NOT NULL DEFAULT 'brand',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "translation_blocked_terms" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "term_hash" TEXT NOT NULL,
    "term_encrypted" TEXT NOT NULL,
    "match_type" TEXT NOT NULL DEFAULT 'exact',
    "severity" TEXT NOT NULL DEFAULT 'medium',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "translation_quality_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT,
    "provider" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "source_lang" TEXT,
    "target_lang" TEXT NOT NULL,
    "message_fingerprint_hash" TEXT,
    "conversation_fingerprint_hash" TEXT,
    "score" INTEGER NOT NULL DEFAULT 100,
    "quality_flags" TEXT NOT NULL DEFAULT '[]',
    "metadata_encrypted" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "ix_glossary_tenant_langs_enabled" ON "translation_glossary_terms"("tenant_id", "source_lang", "target_lang", "enabled");

-- CreateIndex
CREATE INDEX "ix_glossary_tenant_hash" ON "translation_glossary_terms"("tenant_id", "source_term_hash");

-- CreateIndex
CREATE INDEX "ix_protected_term_tenant_enabled" ON "translation_protected_terms"("tenant_id", "enabled");

-- CreateIndex
CREATE INDEX "ix_protected_term_tenant_hash" ON "translation_protected_terms"("tenant_id", "term_hash");

-- CreateIndex
CREATE INDEX "ix_blocked_term_tenant_enabled" ON "translation_blocked_terms"("tenant_id", "enabled");

-- CreateIndex
CREATE INDEX "ix_blocked_term_tenant_hash" ON "translation_blocked_terms"("tenant_id", "term_hash");

-- CreateIndex
CREATE INDEX "ix_quality_event_tenant_created" ON "translation_quality_events"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ix_quality_event_tenant_provider" ON "translation_quality_events"("tenant_id", "provider");

-- CreateIndex
CREATE INDEX "ix_quality_event_tenant_score" ON "translation_quality_events"("tenant_id", "score");
