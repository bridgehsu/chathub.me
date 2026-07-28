-- CreateTable
CREATE TABLE "client_crash_reports" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "process" TEXT NOT NULL,
    "error_name" TEXT,
    "stack" TEXT,
    "reason" TEXT,
    "exit_code" INTEGER,
    "app_version" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "electron_version" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "client_crash_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_client_crash_tenant_received" ON "client_crash_reports"("tenant_id", "received_at");

-- CreateIndex
CREATE INDEX "ix_client_crash_user_received" ON "client_crash_reports"("user_id", "received_at");
