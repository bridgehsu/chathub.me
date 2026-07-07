# MVP4 Final Acceptance

Collected at: 2026-07-01

## 1. MVP4 Scope
MVP4 completes the backend account, auth, RBAC, audit, encrypted metadata storage, Admin Web integration, Desktop backend login, and Desktop safety audit pipeline needed before MVP5 translation work. It does not connect real translation APIs, real AI, real message sending automation, or chat-body upload.

## 2. M4.1-M4.3 Backend Infrastructure Summary
- Backend skeleton: Fastify app, `/health`, `/version`, request id, safe logger, config validation, centralized error handling.
- Database and Prisma: SQLite MVP dev database with Postgres-compatible schema shapes, migrations, and seed.
- Encryption: AES-256-GCM JSON encryption and HMAC lookup hashing for encrypted metadata and lookup fields.

## 3. M4.4 Auth API Summary
Auth supports login, refresh, logout, and `/auth/me`. Refresh tokens are stored as hashes, passwords are hashed, login errors avoid user enumeration, and disabled users are blocked.

## 4. M4.5 RBAC / Users Summary
Admin, Manager, and Agent permissions are enforced through backend middleware and frontend role-aware UI. User management supports Admin-controlled create/update/disable, Agent self-scope filtering, Manager tenant-scope behavior, permission denied auditing, and last-admin protection.

## 5. M4.6 Audit Logs API Summary
`POST /audit/events` and `GET /audit/logs` are implemented. Audit metadata is metadata-only, AES-256-GCM encrypted at rest, filtered by a strict sanitizer, and returned as safe summaries. Audit logs are append-only; no DELETE audit API exists.

## 6. M4.7 Admin Web Integration Summary
Admin Web connects to backend auth and backend APIs for login, users, audit logs, permissions, settings, and DLP rules/alerts. Error states are rendered without sensitive plaintext, and RBAC controls hide or disable restricted actions.

## 7. M4.8 Desktop Auth Integration Summary
Desktop login now uses backend auth. It supports `/auth/me` restore, refresh, logout, role display, backend-down state, and role-specific UI differences. HX auth logout does not clear the WhatsApp session.

## 8. M4.9 Desktop Safety Audit Integration Summary
Desktop safety events now use a metadata-only audit pipeline. Renderer audit events queue and flush after auth. Electron main-process safety events from Send Guard, Recent Message DLP, Visible Redaction, and DLP policy mapping post to `/audit/events`; failures queue locally and do not disable DLP or allow sensitive sends.

## 9. Database Schema Summary
The schema includes Tenant, User, RefreshToken, Permission, AccountEnv, AuditLog, SystemSetting, DlpPolicy, DlpPolicyHit, and DlpAlert. Sensitive metadata fields use encrypted strings; lookup and resource identifiers use hashes.

## 10. Encrypted Storage Summary
Audit metadata, system setting values, account environment metadata, and user email values use AES-256-GCM encrypted storage. Refresh tokens and lookup/resource identifiers are hashed and not stored in plaintext.

## 11. Permission Model Summary
Admin can manage tenant-wide users, settings, permissions, DLP, and audit logs. Manager is tenant-scoped in MVP4. Agent is self-scoped and cannot disable core safety controls or view other users' audit logs.

## 12. Audit Security Summary
Audit metadata rejects raw chat text, contact names, phone/email/bank/crypto/mnemonic values, DOM HTML, screenshots, passwords, tokens, secrets, and master keys. GET audit logs returns safe summaries, not decrypted sensitive metadata.

## 13. Admin Web Pages
Available pages: backend login, home, users, audit logs, permissions, settings, and DLP rules/alerts.

## 14. Desktop Capabilities
Available capabilities: backend login, role display, `/auth/me` restore, refresh/logout, backend down warning, metadata-only audit queue, WhatsApp session independence, role-based safety UI controls, and local DLP/Send Guard continuity.

## 15. DLP / Send Guard / Audit Result
MVP3 real-device acceptance is pass. Send Guard, Recent Message DLP lock, Visible Redaction, and three-level DLP policy events now have metadata-only audit support. Audit failure remains best-effort and does not weaken local protection.

## 16. Quality Gates
Passed: `pnpm typecheck`, `pnpm lint`, `pnpm build`, backend tests, desktop tests, admin-web tests, send-guard static scan. Existing MVP3 no-overlay evidence remains pass.

## 17. Evidence Index
- MVP3: `docs/MVP3_REAL_DEVICE_ACCEPTANCE.json`, `docs/evidence/m3-*-real-device-*.json`
- M4.6: `docs/evidence/mvp4-6-*.json`
- M4.7: `docs/evidence/mvp4-7-*.json`
- M4.8: `docs/evidence/mvp4-8-*.json`
- M4.9: `docs/evidence/mvp4-9-*.json`
- Static scans: `docs/evidence/send_guard_static_scan.json`, `docs/evidence/mvp3-no-overlay-scan.json`

## 18. Security Red Lines
No chat text uploaded. No sensitive values logged. No token/password values logged. No DOM HTML uploaded. No sensitive screenshot evidence added. No real translation API. No real AI. No new send logic beyond the already accepted Send Guard placeholder path.

## 19. MVP4 Conclusion
MVP4 final acceptance: pass.
