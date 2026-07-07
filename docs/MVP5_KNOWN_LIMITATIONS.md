# MVP5 Known Limitations

These are the accepted limitations of the MVP5 translation module as of 2026-07-02.

1. **Google real call** — A real Google Cloud Translation probe passed (HTTP 200 / provider ok). If a deployment is run without the backend Google key configured, the real call is **skipped** and the provider safely degrades (503 / fallback / failure state); it does not silently send text.
2. **AI translation not connected** — No AI/LLM translation or AI-generated reply is wired in. Translation uses the Google provider (plus configured fallback) only.
3. **Telegram / Instagram not connected** — MVP5 is WhatsApp-only. No Telegram or Instagram adapter is included.
4. **Outbound translation is preview + insert only** — Outbound translation produces a preview and inserts into the composer; it never auto-sends.
5. **Auto-send remains prohibited** — No send-button click and no Enter simulation exist on any translation path; Send Guard remains the only send path.
6. **Provider-native glossary support is limited** — Glossary / protected terms are applied in our pipeline. Native provider glossary features may vary per provider and are not fully leveraged.
7. **Language detection is heuristic / provider-auto** — Source-language detection uses heuristics or provider `auto`; low-confidence detections surface a hint and fall back to `auto`.
8. **Quality scoring is rule-based** — The quality score is computed by rules and flags; it is not a human quality assessment.
9. **Cache is a local / in-memory MVP mechanism** — The translation cache is keyed by language + provider and stores no original text. It is a local/in-memory MVP mechanism, not a distributed persistent cache.
10. **Quota is metering-based, not billing** — Quota tracks character/request usage and raises threshold alerts / enforcement. It is statistical metering, not real billing or charge deduction.
11. **Manager scope is tenant-simplified** — As in MVP4, Manager scope is simplified to the tenant boundary rather than fine-grained team scoping.
12. **Test accounts and synthetic data only** — All real-device testing must use test accounts and synthetic data.
13. **No real customer sensitive content in evidence** — Evidence must never contain real customer sensitive content, chat bodies, translated text, DOM HTML, screenshots, or secrets.
14. **MVP6 scope must be confirmed** — The next-phase scope must be confirmed before starting MVP6 (see `docs/MVP6_ENTRY_CRITERIA.md`).

## Documentation Debt (non-blocking)
The following planning / spec / reference documents referenced by the MVP5.7 finalization checklist were never authored and are missing. Shipped behavior is fully covered by the per-milestone acceptance JSON, evidence files, and passing quality gates, so their absence does **not** block functional acceptance — but they should be backfilled:

- `docs/MVP5_PLAN.md`
- `docs/MVP5_TRANSLATION_PIPELINE_SPEC.md`
- `docs/MVP5_GOOGLE_TRANSLATION_PROVIDER_SPEC.md`
- `docs/MVP5_TRANSLATION_SECURITY_SPEC.md`
- `docs/MVP5_TEST_PLAN.md`
- `docs/MVP5_ROLLBACK_PLAN.md`
- `docs/MVP5_GOOGLE_TRANSLATION_SETUP.md`
- `docs/MVP5_3_SETTINGS_STORAGE_NOTE.md`
