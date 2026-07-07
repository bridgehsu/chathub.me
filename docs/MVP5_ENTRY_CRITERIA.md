# MVP5 Entry Criteria

Before MVP5 starts, all criteria below must remain true:

1. MVP3 real-device acceptance is pass.
2. MVP4 final acceptance is pass.
3. Backend, Admin Web, and Desktop quality gates are pass.
4. Google Cloud Translation API key management is confirmed.
5. Translation requests must not include unredacted sensitive content.
6. Text must be redacted or placeholdered before translation.
7. Translation output must not restore sensitive originals for Agent users.
8. Translation cache must not store sensitive originals.
9. Retry and failure handling must not leak originals.
10. Translation API logs must not contain originals.
11. The send path remains protected by Send Guard and DLP Policy.
12. Any later AI translation path must use the same safety boundary.
13. MVP5 phase one only translates received messages and does not auto-send.
14. MVP5 must not bypass DLP.
15. MVP5 must not upload unredacted chat text to any third-party translation API.
