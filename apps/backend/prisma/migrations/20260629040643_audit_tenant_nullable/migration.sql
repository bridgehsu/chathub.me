-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_audit_logs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT,
    "user_id" TEXT,
    "role" TEXT,
    "action_type" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id_hash" TEXT,
    "reason_code" TEXT,
    "metadata_encrypted" TEXT,
    "ip_hash" TEXT,
    "user_agent_hash" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_audit_logs" ("action_type", "created_at", "id", "ip_hash", "metadata_encrypted", "reason_code", "resource_id_hash", "resource_type", "role", "tenant_id", "user_agent_hash", "user_id") SELECT "action_type", "created_at", "id", "ip_hash", "metadata_encrypted", "reason_code", "resource_id_hash", "resource_type", "role", "tenant_id", "user_agent_hash", "user_id" FROM "audit_logs";
DROP TABLE "audit_logs";
ALTER TABLE "new_audit_logs" RENAME TO "audit_logs";
CREATE INDEX "ix_audit_tenant_created" ON "audit_logs"("tenant_id", "created_at");
CREATE INDEX "ix_audit_user_created" ON "audit_logs"("user_id", "created_at");
CREATE INDEX "ix_audit_action" ON "audit_logs"("action_type");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
