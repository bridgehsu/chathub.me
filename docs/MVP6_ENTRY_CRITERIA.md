# MVP6 Entry Criteria

Before MVP6 starts, all criteria below must be confirmed. MVP6 is expected to introduce AI reply *suggestions* (candidates), not autonomous sending.

1. **MVP5 final acceptance is pass** — `docs/MVP5_FINAL_ACCEPTANCE.json` overall = pass.
2. **Decision to enter AI suggestion / AI reply candidates** — the scope of AI assistance is explicitly confirmed before any AI code is written.
3. **AI suggests only, never auto-sends** — AI output is a suggestion; it never triggers a send.
4. **AI input must be redacted context** — AI receives only redacted / placeholdered context, never raw chat bodies.
5. **AI must never receive raw sensitive values** — no phone, email, bank card, crypto address, or mnemonic originals reach the AI.
6. **AI output passes DLP / Send Guard** — every AI-generated text is run through DLP and the Send Guard boundary before it can be used.
7. **AI output only enters the suggestion panel or composer draft** — never a direct outbound message.
8. **No automatic send-button click** — the send path remains manual and Send-Guard-gated.
9. **AI generate / insert / send are audited metadata-only** — all AI actions produce metadata-only, encrypted audit events.
10. **AI prompt / response are not written to ordinary logs** — no prompt or response text in normal debug/app logs.
11. **AI cache must not store sensitive originals** — any AI cache follows the same no-original rule as the translation cache.
12. **Real LLM provider requires key management + secure config** — if a real LLM provider is used, its key is backend-only, encrypted, never logged, never returned to clients.
13. **Local model fallback decision** — decide whether a local/offline model fallback is in scope.
14. **Manager/Admin AI toggle decision** — decide whether Manager/Admin can configure AI on/off per tenant.
15. **No Telegram / Instagram** — continue WhatsApp-only unless a new-platform MVP is explicitly opened.

## Open Questions to Resolve Before MVP6
- Confirm MVP6 = AI reply suggestions (candidate generation) and nothing beyond.
- Confirm which LLM provider (if any) and its key-management model.
- Confirm whether a local-model fallback is required.
- Confirm the Manager/Admin AI configuration surface.
- Confirm that the documentation debt from MVP5 (§ Documentation Debt in `MVP5_KNOWN_LIMITATIONS.md`) is either backfilled or accepted as carried-forward.
