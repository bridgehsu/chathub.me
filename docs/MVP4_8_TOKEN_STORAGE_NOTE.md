# MVP4.8 Desktop Token Storage Note

MVP4.8 uses a temporary development storage model for HX desktop authentication.

- Access token: kept in renderer memory only.
- Refresh token: kept in renderer localStorage for MVP development restore.
- Logout clears HX auth state only and does not clear the WhatsApp Web session.
- The implementation does not print tokens, passwords, or auth response bodies to console logs.

Production migration plan:

- Move refresh tokens to Electron `safeStorage` where available.
- Use macOS Keychain / Windows Credential Manager for durable platform storage.
- Keep access tokens in memory.
- Add rotation and revocation monitoring around the safer storage adapter.
- Keep evidence and logs metadata-only.

Known MVP risk:

- localStorage is not a production-grade secure store.
- This is acceptable only for the MVP local development build and must be replaced before production rollout.
