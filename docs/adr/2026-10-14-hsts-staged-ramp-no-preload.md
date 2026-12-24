# ADR: HSTS is ramped in stages from an env-driven setting, and never preloaded

Accepted 2026-10-14. The owner decides anything that touches the live apex site or its DNS.

`preload` is removed permanently: it is one-way, and removal takes months. Reopening it needs a new ADR, at least a year of a clean apex under our control, and a bank partner, regulator or pen test that requires it.

The console reads `HSTS_MAX_AGE_SECONDS` (default 86400) and `HSTS_INCLUDE_SUBDOMAINS` (default `false`); `apps/admin/src/lib/security-headers.mjs` validates them. The customer app's nginx sends a fixed `max-age=86400`. Raising a value is one stage at a time, on leaf hosts only. "Clean" means no certificate or monitor alert, no TLS-error report, and the expected header on every host.

- S0 `max-age=86400`: now.
- S1 `max-age=604800; includeSubDomains`: after a scheduled check of each host's header, certificate expiry and https redirect exists and alerts somewhere a human reads. It is not built.
- S2 `max-age=2592000; includeSubDomains`: after one clean week at S1.
- S3 `max-age=15768000; includeSubDomains`: after one clean month at S2; may be skipped if the S4 gate is met.
- S4 `max-age=31536000; includeSubDomains`: about go-live + 60 to 65 days, after one observed automated certificate renewal per host (the first renewal is the first lockout risk).
- S5 `max-age=63072000; includeSubDomains`: S4 + 6 months, clean.

`includeSubDomains` goes on the apex domain only when every host under it serves a valid certificate over https or is gone. That is a one-to-two-year commitment: lowering `max-age` reaches only browsers that come back.
