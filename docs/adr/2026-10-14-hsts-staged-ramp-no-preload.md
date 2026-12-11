# ADR: HSTS is ramped in stages from an env-driven setting, and never preloaded

**Status:** accepted (phased). **Date:** 2026-10-14. Step flips belong to the deploy owner (chat 4 1). Nitro decides anything that touches the live apex site or its DNS.

Option chosen: a staged ramp per host class, apex `includeSubDomains` only after a zone audit, and `preload` removed from the plan permanently. Preload is one-way (removal takes months); a new ADR is needed to reopen it, and only if the apex has run one year with `includeSubDomains` for 90 days without incident after S5, the apex is under our control, and a bank partner, regulator or penetration test requires it.

## Configuration

`HSTS_MAX_AGE_SECONDS` (integer 0..63072000, default 86400) and `HSTS_INCLUDE_SUBDOMAINS` (`true`/`false`, default `false`), read at runtime so one image runs at a different stage per deployment. Validation is in `apps/admin/src/instrumentation.ts`. There is no `HSTS_PRELOAD`.

`isRegistrableDomain` is conservative and not the Public Suffix List: private suffixes such as `x.vercel.app` pass as a leaf. `APP_ENV=staging`, or unset under `NODE_ENV=production`, is production posture and can pin a year.

## Ramp

Stage values apply per host. `includeSubDomains` goes on leaf hosts (`admin.`, `join.`) from S1. "Clean" means no certificate or monitor alerts, no TLS-error reports, and the expected header on every host.

| Stage | Value                                 | When it may start                     | Gate                                                                                               |
| ----- | ------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| S0    | `max-age=86400`                       | now                                   | none                                                                                               |
| S1    | `max-age=604800; includeSubDomains`   | after the `hsts-check` monitor exists | monitor scheduled and alerting somewhere a human reads                                             |
| S2    | `max-age=2592000; includeSubDomains`  | after one clean week at S1            | clean                                                                                              |
| S3    | `max-age=15768000; includeSubDomains` | after one clean month at S2           | clean                                                                                              |
| S4    | `max-age=31536000; includeSubDomains` | about go-live + 60 to 65 days         | at least one observed automated certificate renewal per host (the monitor sees `notAfter` advance) |
| S5    | `max-age=63072000; includeSubDomains` | S4 + 6 months                         | clean                                                                                              |

S3 lasts until the S4 gate is met. S3 may be skipped if S2 was clean for the full month and the S4 gate is met. S4 waits for a renewal because the first renewal is the first moment a pinned user could be locked out by a broken renewal job.

## Apex `intafaced.com` (Vercel, outside this repo)

Keep Vercel's two-year host-only header untouched. Add `includeSubDomains` at the apex only after all of these hold:

- the `www` certificate is fixed (expired since 2026-09-15);
- a full Hostinger zone export is reconciled against the host inventory;
- every A and CNAME record serves a valid certificate or is deleted (`autodiscover` and `autoconfig` are accepted as browser-unreachable);
- the email provider's link-tracking domain is on HTTPS, or tracking is off;
- LiveKit and media hosts are on `wss`/`https`.

Ramping the apex down to `604800; includeSubDomains` would weaken returning visitors' pin, so start the apex ramp at `2592000` once the zone audit is clean.

## Who owns the header

- Caddy is the single HSTS owner for every host it terminates (join and admin). It must emit the header from the same validated values and replace or defer any app header: a user agent processes only the first header (RFC 6797 section 8.1). The `header`/`defer` semantics are unverified; test when the config lands. Until then join sends no HSTS: join does not go live without Caddy emitting the stage value (launch-checklist item for chat 4 1).
- `svc-edge` keeps sending none (`hardening.test.ts` asserts it).
- Customer nginx moves to the same two variables later.

## Monitoring required before the later stages

A scheduled `hsts-check` (planned as `tooling/scripts/hsts-check.mjs`, not yet written) for every inventoried host: expected value per stage, certificate expiry more than 14 days away, same-host http-to-https redirect. It must refuse `HSTS_INCLUDE_SUBDOMAINS=true` on a registrable domain.

## Reversibility

Lowering `max-age` reaches only returning browsers; users pinned at S4 stay pinned up to a year. `HSTS_MAX_AGE_SECONDS=0` clears the policy; use it only when leaving HTTPS for good. Apex `includeSubDomains` is a one-to-two-year commitment for every name under the domain.

Revisit immediately on any new subdomain, new email or CDN provider, change of TLS terminator, or certificate-expiry alert.

## Open items (chat 4 1)

1. `https://www.intafaced.com` serves an expired certificate: www redirects to the apex and the wildcard domain is removed; needs whoever holds the Vercel project and the DNS account.
2. A read-only export of the Hostinger DNS zone for `intafaced.com`.
3. Final hostnames: admin and join behind Caddy; `app.` reserved and not in this launch; no `api.`/`edge.` host.
