# Developers Docs, Fees, Help Center, Status, and Support Tickets

Public developer portal, fee tiers, help articles, system status, notices, guest support, and authenticated support tickets.

## Sub-features

### Beta screens in this area

- `/developers` (**Developers**) — Connect to INTAFACED from your own code
- `/developers/:section` (**Developer section**) — One section of the developer portal
- `/developers/changelog` (**Changelog**) (alias -> `/developers?at=changelog`)
- `/developers/errors/auth` (**Authentication and permission errors**) (alias -> `/developers?at=errors-auth`)
- `/developers/hosts` (**Base addresses**) (alias -> `/developers?at=hosts`)
- `/developers/idempotency` (**Idempotent order placement**) (alias -> `/developers?at=idempotency`)
- `/developers/permissions` (**API permissions**) (alias -> `/developers?at=permissions`)
- `/developers/status` (**Service status**) (alias -> `/status?at=api`)
- `/fees` (**Trading fees**) — Maker and taker rates by pair group and tier
- `/fees/my-tier` (**My fee tier**) (alias -> `/fees?at=my-tier`)
- `/help` (**Help centre**) — Find answers and contact support
- `/helpdetail` (**Help article**) — Published guidance
- `/help/mule-policy` (**Money mule policy**) (alias -> `/help?at=mule-policy`)
- `/help/official-channels` (**Official channels**) (alias -> `/help?at=official-channels`)
- `/notice` (**Notices**) — Product announcements
- `/status` (**Platform status**) — Trading mode of each market
- `/support` (**/support**)
- `/support/new` (**New support request**) — Tickets and published answers
- `/support/tickets` (**My requests**) — Tickets and published answers
- `/support/tickets/:ticketId` (**Support request**) — Tickets and published answers
- `/support/guest/request` (**Your request**) — Read and reply by link
- `/support/guest/verify` (**Open your request**) — Use the link Support emailed

### Launch journeys covered

- **J-ops-console-02**: Find a customer and see everything about them in one place (6 steps, 6 automated — tests: `apps/customer/tests/real-app/J-ops-console-02-cross-search.pw.mjs`, `apps/customer/tests/real-app/J-ops-console-02-customer-record.pw.mjs`, `apps/customer/tests/real-app/J-ops-console-02-customer-search.pw.mjs`, `apps/customer/tests/real-app/J-ops-console-02-documents.pw.mjs`, `apps/customer/tests/real-app/J-ops-console-02-lookup.pw.mjs`)
- **J-ops-console-07**: Reconcile the books: define controls, run them and resolve breaks (10 steps, 10 automated — tests: `apps/customer/tests/real-app/J-ops-console-07-resolve.pw.mjs`, `apps/customer/tests/real-app/J-ops-console-07.pw.mjs`)
- **J-ops-console-27**: The money loop reconciles to the cent (8 steps, 8 automated — tests: `apps/customer/tests/real-app/J-ops-console-27.pw.mjs`)
- **J-ops-console-28**: Our builder fees keep coming in because our builder address stays in the venue's required mode (4 steps, 4 automated — tests: `apps/customer/tests/real-app/J-ops-console-28.pw.mjs`)
- **J-support-public-20**: Handle a money question without moving money (9 steps, 9 automated — tests: `apps/customer/tests/real-app/J-support-public-20-custodial.pw.mjs`, `apps/customer/tests/real-app/J-support-public-20-venue.pw.mjs`)

## How to get to it (user POV)

- **Developers** (`/developers`): Navigate directly to `/developers`.
- **Developer section** (`/developers/:section`): Navigate directly to `/developers/auth`.
- **Changelog** (`/developers/changelog`): Navigate directly to `/developers/changelog`.
- **Authentication and permission errors** (`/developers/errors/auth`): Navigate directly to `/developers/errors/auth`.
- **Base addresses** (`/developers/hosts`): Navigate directly to `/developers/hosts`.
- **Idempotent order placement** (`/developers/idempotency`): Navigate directly to `/developers/idempotency`.
- **API permissions** (`/developers/permissions`): Navigate directly to `/developers/permissions`.
- **Service status** (`/developers/status`): Navigate directly to `/developers/status`.
- **Trading fees** (`/fees`): Navigate directly to `/fees`.
- **My fee tier** (`/fees/my-tier`): Navigate directly to `/fees/my-tier`.
- **Help centre** (`/help`): Navigate directly to `/help`.
- **Help article** (`/helpdetail`): Navigate directly to `/helpdetail`.
- **Money mule policy** (`/help/mule-policy`): Navigate directly to `/help/mule-policy`.
- **Official channels** (`/help/official-channels`): Navigate directly to `/help/official-channels`.
- **Notices** (`/notice`): Navigate directly to `/notice`.
- **Platform status** (`/status`): Navigate directly to `/status`.
- **/support** (`/support`): Navigate directly to `/support`.
- **New support request** (`/support/new`): Open **More** > **New support request** or navigate to `/support/new`.
- **My requests** (`/support/tickets`): Open **More** > **My requests** or navigate to `/support/tickets`.
- **Support request** (`/support/tickets/:ticketId`): Open **More** > **Support request** or navigate to `/support/tickets/sample-ticket`.
- **Your request** (`/support/guest/request`): Navigate directly to `/support/guest/request`.
- **Open your request** (`/support/guest/verify`): Navigate directly to `/support/guest/verify`.

## Driving it with control-intafaced

```bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve
node tooling/verify/control-intafaced.mjs --checkout doctor
node tooling/verify/control-intafaced.mjs --checkout navigate "/developers"
node tooling/verify/control-intafaced.mjs --checkout snapshot
node tooling/verify/control-intafaced.mjs --checkout screenshot
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout cleanup
```

Observed accessible locators from real-app journey tests:

- `role=link name='Open record'`
- `data-testid="search-accounts"`
- `data-testid="search-account-row"`
- `data-testid="search-ledger"`
- `data-testid="search-payments"`
- `data-testid="unwired-payments.reference"`
- `data-testid="customer-tab-money"`
- `data-testid="search-ledger-none"`
- `data-testid="cross-search-problem"`
- `role=meter`
- `role=progressbar`
- `role=button name='Open customer record'`
- `role=button name='Ask a second founder to approve the acceptance'`
- `role=button name='Approve this request'`
- `role=button name='Run the approved request'`
- `data-testid="alert-resolve"`
- `data-testid="alert-resolve-submit"`
- `data-testid="alert-feed"`

What proves it works:

- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.
- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).
- `console --errors-only` shows zero uncaught exceptions or React render crashes.
- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.

## Gotchas

- Sample concrete detail routes: /helpdetail?id=kb-deposit-trading and /developers/auth.
- Public docs/status/fees pages must render honestly with zero uncaught errors even when signed out.
- Ops-console journeys touch apps/admin (founder console on slot admin port) alongside customer surfaces.
