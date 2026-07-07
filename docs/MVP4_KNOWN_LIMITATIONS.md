# MVP4 Known Limitations

1. SQLite remains the MVP local development database; production should use PostgreSQL.
2. Desktop token storage remains an MVP temporary approach and should migrate to Electron safeStorage, macOS Keychain, or Windows Credential Manager.
3. Password hashing is implemented with the current backend password module; if Argon2id is unavailable in a target deployment, bcrypt is an MVP fallback and Argon2id remains the production recommendation.
4. KMS, Vault integration, and key rotation are reserved for production hardening.
5. Some Admin Web statistics are minimal or composed values for MVP4 rather than full analytics.
6. Manager team scope is simplified to tenant scope in MVP4.
7. WhatsApp data still does not upload chat bodies.
8. Real translation API integration is not connected.
9. Real AI integration is not connected.
10. Telegram and Instagram integrations are not connected.
11. The current focus remains WhatsApp plus the safety-control loop.
12. DLP real-device acceptance must continue to use test accounts and must not use real customer data.
