# MVP5 Demo Script — Translation Pipeline

Use test accounts and synthetic data only. No real customer sensitive content may be entered or captured. Do not save full WhatsApp screenshots.

## A. Desktop Client Demo

1. Open HX Translator (desktop).
2. Log in with the HX sub-account (backend auth).
3. Open the WhatsApp test conversation.
4. Confirm **Visible Privacy Redaction** is on (received bubbles show redacted sensitive values).
5. Confirm **Send Guard** is on (composer send path is guarded).
6. Confirm **DLP Policy** is on (outbound sensitive content is blocked/replaced per policy).
7. Enable **received-message translation**.
8. Show a received message rendered **inside its original bubble** — redacted original text plus the translation below a divider (no overlay, no external block).
9. Switch the **conversation language** setting (target language).
10. Trigger **retranslate** on the currently visible messages (visible-batch, scoped to the main conversation).
11. Trigger a **translation failure** state (e.g. provider timeout / disabled provider) — bubble shows a safe failure state with an error code, no raw text.
12. Click **manual retranslate** on that bubble — it retries (bounded) and is idempotent.
13. Show **fallback** to the configured fallback provider for a safe payload.
14. Open the **outbound translation preview**.
15. Type a normal Chinese test sentence in the source box.
16. Generate the target-language **preview**.
17. Click **insert into composer** — text lands in the WhatsApp input box only.
18. Confirm **it was not auto-sent** (no send click, no Enter simulation; message stays as a draft).
19. Type **sensitive content** (synthetic phone/email/card) and confirm **DLP blocks** it before any translation/insert.
20. Show a **low-quality translation hint** and a **blocked-term hit** (blocked term prevents auto-insert).

## B. Admin Web (Backend Console) Demo

1. Open the HX Admin Web console.
2. Log in as **Admin**.
3. Open **Translation Settings** (provider, enable, langs, fallback, timeout, retry, rate limit, quota, alert threshold).
4. Review **provider / quota / usage** (usage is metadata-only: char counts, request counts, languages, status).
5. Open the **Glossary** management view.
6. Open **Protected Terms**.
7. Open **Blocked Terms**.
8. Open **Quality statistics** (rule-based scores and flags).
9. Open the **Audit log** view.
10. Confirm the console shows **no chat body, no translation body, and no sensitive original text** — terms are not echoed in plaintext, audit entries are metadata-only summaries.

## C. What the Demo Must Prove
- Translation never leaves the redaction boundary: only redacted text is translated.
- Outbound is preview + insert only; nothing is sent automatically.
- Send Guard, DLP, and Visible Redaction remain active throughout.
- No secret, chat body, or translation body is visible in the Admin console or logs.
