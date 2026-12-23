# svc-pay

What is left of the payments server: the reads and freezes that an open page or another service still asks. It moves no money and posts nothing to the ledger.

Merchant payments, deposits, withdrawals, settlement, payouts, refunds, chargebacks, conversion and the custody rails wait in git at the tag `before-purge-2026-12-22`: INTAFACED holds no customer money at launch (project-state decision PR #5488). Their tables and rows stay, in `drizzle/`.

## Who asks it what

- **The app**: `withdrawal.limits` and `withdrawal.tierLimits`, Home's `workItems.list`, and the TEST money of a developer sandbox (`sandboxFunds.*`).
- **Founders**: `founderAdmin.limits.*` publishes the withdrawal limits (setting or raising one needs a second founder; a limit nobody set refuses by name). The check a withdrawal has to pass (`limits/guards.ts`) waits here with its tests; no withdraw path is in the code. `accountControls.*` with `merchantState.*` freezes a business. Both need the signed founder, live identity entitlement and an interactive session with a second factor.
- **svc-identity**: which payment permissions an owner or a team member holds, whether a business asks for a second factor, step-up grants, invitations sent to an email, and what is still open before an account closes. A failed read is a 503, never an empty list.
- **svc-support, svc-ops, svc-bank, svc-ledger, svc-agents**: whose a record is, where a withdrawal went, the restore watermark, withdrawal addresses, deposits already recorded, custody items still open, and a business's refund and dispute counts.

## Rules

- A freeze of a business first settles every payout and payment question identity was still asked. If identity does not answer, the freeze is refused and nothing is discarded.
- A stored payment permission is checked again against the live state of the business on every call. A sandbox API key is refused on every call.
- With `S2S_AUTH_MODE` and signing set, a failed key-signed call is never retried on the shared secret. Setup: `crates/svc-ledger/CALLER-BINDING.md`.
- Settings with no default refuse by name while blank: `PAY_WITHDRAWAL_LIMITS` (`off` or `required`), `PAY_SANDBOX_FUND_AMOUNT`, `PAY_SANDBOX_RESETS_PER_DAY` and the three `PAY_TEAM_EMAIL_INVITE_*`.
