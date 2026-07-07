# MVP5 Final Acceptance — Translation Pipeline

Collected at: 2026-07-02

## 1. MVP5 Scope
MVP5 adds a privacy-safe translation layer on top of the MVP3 redaction / Send Guard / DLP boundary and the MVP4 backend / auth / RBAC / audit foundation. It covers inbound (received-message) translation shown inside the original bubble, outbound translation *preview* that only inserts into the composer (never auto-sends), a backend Google Translation provider with strict secret handling, language/provider preferences with a safe cache, retry / fallback / manual retranslate, Admin translation configuration with usage metering and quota, and a glossary / protected-term / blocked-term / quality-scoring layer.

MVP5 does **not** connect AI-generated replies, does **not** auto-send, and does **not** add Telegram or Instagram. It does not change any previously accepted DLP, Send Guard, Visible Redaction, or Audit behavior.

## 2. MVP5.0 / M5.1 — Received-Message Translation Summary
Received messages are translated through the backend translation proxy. Text is redacted **before** translation; only already-redacted text reaches the provider. Translation is shown inside the original bubble (no overlay), is reversible via restore, and is idempotent. Raw message fields and un-redacted sensitive text are rejected before any provider call. Audit is metadata-only and encrypted. Missing key returns 503 (safe degrade). Evidence: `docs/evidence/mvp5-1-*.json`.

## 3. M5.1 (Outbound) — Send Translation Preview Summary
Outbound translation produces a preview that is only inserted into the composer input. It never clicks send, never simulates Enter, and never bypasses Send Guard or DLP. DLP still runs before outbound translation, and unsafe payloads are rejected. `inserted_not_sent` is true. Evidence: `docs/evidence/mvp5-1-*.json`, `docs/evidence/mvp5-3-*.json`.

## 4. M5.2 — Google Provider Configuration Summary
The Google Cloud Translation provider is backend-only. The API key is read from backend environment / tenant-encrypted config and is never returned to Admin Web or Desktop, never logged, and never committed (`.env.example` uses a placeholder). A safe-payload gate rejects unsafe payloads *before* any Google call. Provider error payloads are hidden from clients. A real Google probe returned HTTP 200 / provider ok with translated length recorded only (translated text absent). Evidence: `docs/evidence/mvp5-2-*.json`, `docs/evidence/mvp5-google-translation-real-device-fix.json`.

## 5. M5.3 — Language Settings & Cache Summary
Global and per-conversation language settings and provider preference are supported. Desktop language settings are stored locally only; the backend does not persist per-user language settings as chat data. The translation cache key includes language and provider, and the cache stores no raw / redacted / original text. Settings storage contains no secret and no chat text. Evidence: `docs/evidence/mvp5-3-*.json`. See also `docs/MVP5_3_SETTINGS_STORAGE_NOTE.md` (see §17 — this note is missing and tracked as documentation debt).

## 6. M5.4 — Failure Recovery / Retry / Fallback Summary
Provider timeout / error produces a safe error state shown in the bubble with no raw text and no provider payload leak. Retry is bounded (`retry_limit`). Manual single-bubble retranslate is idempotent. Visible-batch retranslate is scoped to the main visible conversation. Provider fallback runs only for safe payloads; unsafe payloads get no retry and no fallback. The retry/fallback queue stores no raw / redacted / translated text. Agents cannot clear all cache. Real-device reliability verified. Evidence: `docs/evidence/mvp5-4-*.json`.

## 7. M5.5 — Admin Configuration / Usage / Quota Summary
Admin translation settings (provider, enable, langs, fallback, timeout, retry, rate limit, quota, alert threshold) are RBAC-gated and stored with an encrypted config field. Usage is recorded metadata-only (char count, request count, langs, hashes, status — no text). Quota threshold alerts fire and quota-exceeded is enforced. Desktop fetches settings, respects provider and quota policy, and falls back to cached safe settings when the backend is offline. Agents cannot override provider policy. The Admin UI shows no secret and no chat/translation text. Evidence: `docs/evidence/mvp5-5-*.json`.

## 8. M5.6 — Glossary / Protected Terms / Quality Summary
Glossary terms, protected terms, and blocked terms are stored AES-256-GCM encrypted with HMAC lookup hashes; GET routes never return plaintext terms. Protected terms and glossary are applied to translation; blocked terms are detected and prevent auto-insert. Quality is scored by rules and low-quality output is flagged. DLP has priority over glossary, and a sensitive term cannot be registered as a protected term to bypass redaction. Regex safety is enforced. Evidence: `docs/evidence/mvp5-6-*.json`.

## 9. Desktop Completed Capabilities
- Inbound translation rendered inside the original bubble (no overlay), reversible restore, idempotent apply.
- Language / provider preferences (local), per-conversation language selection.
- Manual retranslate (single bubble) and visible-batch retranslate scoped to the main conversation.
- In-bubble failure state, retry control, low-confidence language hint.
- Outbound translation preview → composer insert only (Send Guard / DLP unchanged).
- Desktop fetches backend translation settings; respects provider/quota policy; cached-safe fallback when offline.
- Blocked-term / low-quality handling and desktop rules cache (no chat text).
- Metadata-only translation audit queue.

## 10. Backend Completed Capabilities
- Backend translation proxy for already-redacted received text with auth required.
- Google provider (backend-only key) with safe-payload gate and hidden provider error payloads.
- Tenant translation settings with encrypted config and RBAC.
- Usage metering (metadata-only) and quota threshold alerts / enforcement.
- Glossary / protected-term / blocked-term storage (encrypted + hashed) and quality events (metadata encrypted).
- Metadata-only, encrypted translation audit events.

## 11. Admin Web Completed Capabilities
- Translation settings page (provider / quota / usage) with no secret and no chat/translation text.
- Glossary, protected-term, and blocked-term management (no plaintext term echo on read).
- Quality statistics view.
- Audit log visibility with metadata-only summaries.

## 12. Translation Core Completed Capabilities
- Redact-before-translate and restore-after-translate placeholder handling.
- Language / provider / cache-key logic (cache stores no original text).
- Glossary / protected-term application and blocked-term detection.
- Rule-based quality evaluation.
- 42 translation-core unit tests passing.

## 13. Security Boundary Check
| Red line | Status |
|---|---|
| Visible Privacy Redaction still on | pass |
| Send Guard still on | pass |
| DLP Policy still on | pass |
| No auto-send logic | pass |
| No send-button click | pass |
| No Enter simulation | pass |
| No chat text uploaded | pass |
| No un-redacted sensitive value uploaded to translation API | pass |
| No raw / redacted / translated text stored in backend | pass (schema is metadata + encrypted + hash only) |
| No text logged | pass |
| No DOM HTML logged | pass |
| No Google key logged / returned to client | pass |
| No provider secret logged | pass |
| No sensitive screenshot evidence | pass |
| DLP priority over glossary | pass |
| Sensitive term cannot be protected | pass |

## 14. Evidence Index
- Aggregate: `docs/MVP5_ACCEPTANCE.json`, `docs/MVP5_1..6_ACCEPTANCE.json`
- M5.1: `docs/evidence/mvp5-1-*.json`
- M5.2: `docs/evidence/mvp5-2-*.json`, `docs/evidence/mvp5-google-translation-real-device-fix.json`
- M5.3: `docs/evidence/mvp5-3-*.json`
- M5.4: `docs/evidence/mvp5-4-*.json` (incl. `mvp5-4-real-device.json`)
- M5.5: `docs/evidence/mvp5-5-*.json`
- M5.6: `docs/evidence/mvp5-6-*.json`
- Static scans: `docs/evidence/send_guard_static_scan.json`, `docs/evidence/mvp3-no-overlay-scan.json`
- Prior gates: `docs/MVP3_REAL_DEVICE_ACCEPTANCE.json`, `docs/MVP4_FINAL_ACCEPTANCE.json`

## 15. Quality Gate Results
| Gate | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass |
| `pnpm build` | pass |
| backend tests | pass (112/112) |
| desktop tests | pass (246/246) |
| admin-web tests | pass (33/33) |
| translation-core tests | pass (42/42) |
| send-guard static scan | pass (0 findings, 68 files) |
| no-overlay scan | pass (no absolute/fixed positioning in translation injectors; in-bubble mount) |
| secret scan | pass (no key/token/secret in MVP5 docs/evidence) |
| evidence scan | pass (no raw/redacted/translated text, no DOM HTML, no screenshot, no PII in MVP5 evidence) |

Total tests: 433 passed / 0 failed.

## 16. Real-Device Acceptance Status
- MVP3 real-device acceptance: pass (`docs/MVP3_REAL_DEVICE_ACCEPTANCE.json`).
- MVP5.4 translation reliability real-device: pass (`docs/evidence/mvp5-4-real-device.json`).
- Google real provider probe: pass — HTTP 200 / provider ok, fallback not used, safe payload confirmed, translated text absent (`docs/evidence/mvp5-google-translation-real-device-fix.json`).
- No remaining must-do real-device items.

## 17. Known Limitations Summary
- The MVP5 planning/spec docs referenced by the finalization checklist are **missing** and recorded as documentation debt (see §5 of `docs/MVP5_KNOWN_LIMITATIONS.md`): `MVP5_PLAN.md`, `MVP5_TRANSLATION_PIPELINE_SPEC.md`, `MVP5_GOOGLE_TRANSLATION_PROVIDER_SPEC.md`, `MVP5_TRANSLATION_SECURITY_SPEC.md`, `MVP5_TEST_PLAN.md`, `MVP5_ROLLBACK_PLAN.md`, `MVP5_GOOGLE_TRANSLATION_SETUP.md`, `MVP5_3_SETTINGS_STORAGE_NOTE.md`. These are planning/reference documents; the shipped behavior is covered by per-milestone acceptance JSON + evidence + passing quality gates, so their absence does not block functional acceptance but should be backfilled.
- Full detail in `docs/MVP5_KNOWN_LIMITATIONS.md` (AI not connected, outbound preview only, cache/quota MVP scope, quality is rule-based, etc.).

## 18. MVP5 Conclusion
MVP5 final acceptance: **pass**.

All eight functional areas pass, all security red lines hold, all quality gates pass, and real-device + real-Google verification are complete. The only open item is documentation debt (missing planning/spec docs, §17), which is non-blocking and tracked for backfill. No auto-send, no AI reply, and no Telegram/Instagram were introduced.
