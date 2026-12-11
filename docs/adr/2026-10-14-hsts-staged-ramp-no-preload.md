# ADR: HSTS is ramped in stages from an env-driven setting, and never preloaded

**Status:** accepted (phased). **Date:** 2026-10-14. Step flips belong to the deploy owner (chat 4 1). Nitro decides anything that touches the live apex site or its DNS.

`preload` is removed from the plan permanently (one-way, removal takes months); reopening needs a new ADR, only after a year at the apex with `includeSubDomains` for 90 days without incident after S5, apex under our control, and a bank partner, regulator or pen test requiring it.

Config: `HSTS_MAX_AGE_SECONDS` (0..63072000, default 86400) and `HSTS_INCLUDE_SUBDOMAINS` (default `false`), validated in `apps/admin/src/instrumentation.ts`; there is no `HSTS_PRELOAD`. `isRegistrableDomain` is not the Public Suffix List. `APP_ENV=staging`, or unset under `NODE_ENV=production`, is production posture.

## Ramp

`includeSubDomains` goes on leaf hosts (`admin.`, `join.`) from S1. "Clean" means no certificate or monitor alerts, no TLS-error reports, expected header on every host.

| Stage | Value                                 | When it may start                                                                                                                      |
| ----- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| S0    | `max-age=86400`                       | now                                                                                                                                    |
| S1    | `max-age=604800; includeSubDomains`   | after the `hsts-check` monitor exists and alerts somewhere a human reads                                                               |
| S2    | `max-age=2592000; includeSubDomains`  | after one clean week at S1                                                                                                             |
| S3    | `max-age=15768000; includeSubDomains` | after one clean month at S2                                                                                                            |
| S4    | `max-age=31536000; includeSubDomains` | about go-live + 60 to 65 days, after one observed automated certificate renewal per host (the first renewal is the first lockout risk) |
| S5    | `max-age=63072000; includeSubDomains` | S4 + 6 months, clean                                                                                                                   |

S3 may be skipped if S2 was clean for the full month and the S4 gate is met.

## Apex `intafaced.com` (Vercel, outside this repo)

Keep Vercel's two-year host-only header. Add `includeSubDomains` at the apex only after: the `www` certificate is fixed (expired since 2026-09-15); a Hostinger zone export is reconciled with the host inventory; every A and CNAME serves a valid certificate or is deleted; the email link-tracking domain is on HTTPS or off; LiveKit and media hosts are on `wss`/`https`. Start the apex ramp at `2592000`, not `604800`.

## Header owner

Caddy is the single HSTS owner for hosts it terminates (join and admin), emitting the validated values and replacing or deferring any app header (RFC 6797 section 8.1); `header`/`defer` semantics are unverified. Join does not go live without Caddy emitting the stage value. `svc-edge` sends none (`hardening.test.ts`).

## Monitoring and reversibility

Before later stages, a scheduled `hsts-check` (planned as `tooling/scripts/hsts-check.mjs`, not yet written) checks each host's value, certificate expiry over 14 days and http-to-https redirect, and refuses `HSTS_INCLUDE_SUBDOMAINS=true` on a registrable domain. Lowering `max-age` reaches only returning browsers; apex `includeSubDomains` is a one-to-two-year commitment.

## Open items (chat 4 1)

1. `www.intafaced.com` serves an expired certificate; needs the Vercel and DNS account holder.
2. A read-only Hostinger DNS zone export.
3. Final hostnames: admin and join behind Caddy; `app.` reserved; no `api.`/`edge.` host.
