CREATE TABLE "protocol_accounts" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "phone_hash" TEXT NOT NULL,
  "phone_encrypted" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending_authorization',
  "auth_encrypted" TEXT,
  "last_error_code" TEXT,
  "last_connected_at" TIMESTAMP(3),
  "created_by_user_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "protocol_accounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "protocol_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_protocol_account_phone" ON "protocol_accounts"("tenant_id", "phone_hash");
CREATE INDEX "ix_protocol_account_tenant_status" ON "protocol_accounts"("tenant_id", "status");
