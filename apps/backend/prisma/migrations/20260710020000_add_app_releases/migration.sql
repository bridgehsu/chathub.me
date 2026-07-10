-- CreateTable
CREATE TABLE "app_releases" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT,
    "platform" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'stable',
    "download_url" TEXT NOT NULL,
    "file_size" INTEGER,
    "sha256" TEXT NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "min_supported_version" TEXT,
    "release_notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'published',
    "published_by" TEXT,
    "published_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_release_ver" ON "app_releases"("platform", "channel", "version");
CREATE INDEX "ix_release_platform" ON "app_releases"("platform", "status");
