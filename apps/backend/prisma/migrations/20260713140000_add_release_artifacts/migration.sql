-- ReleaseArtifact: 安装包上传 MinIO 记录；AppRelease 可选关联 artifact_id
ALTER TABLE "app_releases" ADD COLUMN "artifact_id" TEXT;

CREATE TABLE "release_artifacts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "platform" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "bucket_key" TEXT NOT NULL,
    "download_url" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "mime_type" TEXT NOT NULL,
    "uploaded_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "release_artifacts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ix_release_artifact_platform" ON "release_artifacts"("platform", "created_at" DESC);
