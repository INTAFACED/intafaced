# svc-identity

One account, one verification, one rank: owns accounts, credentials, sessions, KYC state and the rank graph, and is the only writer to `rank_state`.

## API

- Owner settings with NO DEFAULT refuse when blank, e.g. `IDENTITY_KYC_REJECT_REASONS` (`kyc.reason_codes_unset`), `IDENTITY_KYC_CAPABILITIES_BY_LEVEL` (unset grants none), `IDENTITY_MAX_SUB_ACCOUNTS` (`auth.sub_account_cap_unset`; owner-explicit 25 is allowed), `IDENTITY_ACTION_APPROVAL_POLICIES` (`action_approval.policy_unset`). Password-reset and email-confirm settings unset: `auth.reset_unwired`, `auth.email_confirm_unwired`.
- KYC: `kyc.submit` grants nothing; `provider_ref` is never client-written or returned. Approval needs `admin:compliance` + MFA and nobody reviews their own KYC (`auth.kyc_self_review`). There is no verification-provider integration.
- Zero-KYC follows custody: `checkAccess` short-circuits for a non-custodial `protocol` module; nothing here may gate such a surface.
- Trading checks (J-cex-spot-01 #3): sanctions screening against `IDENTITY_SANCTIONS_PERSONS_LIST` (unset refuses `kyc.screening_list_unset`). Clear grants `trade_crypto` only; a hit is a pending record for compliance, answered `held`.
- Refresh reuse revokes every session; that revocation commits outside the detecting transaction, or throwing would roll it back.
- API keys cannot carry `trade:withdraw`, `admin:treasury`, `bank:card` or `agents:execute` (running an agent spends the person's own money); `pay:payout` only through `auth.stepUpPay` (D-145).
- A standing customer instruction grants only for an active, unfrozen user, the authenticated trade owner, one `order.place`. `ownerService` is a label, not proof: svc-trade must accept the call only from an authenticated svc-bank.
- `REGISTRATION_OPEN=false` closes registration; `REGISTRATION_EMAIL_ALLOWLIST` opens it to listed addresses only, all others get `identity.registration_closed`. Signed-out reset and handle recovery answer `{accepted:true}` for every address, so none can be probed.
- Production refuses to boot without argon2id and without `IDENTITY_TOTP_SECRET_KEY`; `IDENTITY_MAIL_TRANSPORT=local-outbox` works only in `dev` or `test`.
- Not built: mailed code for in-session freeze, the `identity.security.self_frozen` event, TOTP and refresh-hash key rotation.
- Retired slices (saved recipients, pay QR codes, membership offer, social feed, and outside-app OAuth provider authorisation) left the code and wait in git at the tag `before-purge-2026-12-25` (project-state decision PR #5314).
- Retired in the same way (project-state decision PR #5314, tag `before-purge-2026-12-25`): the saved settings no app reads (trade views, account display, home tiles, one-click trading, desk layouts with their support read, chart templates, desk settings, favourites, social settings and ticket defaults), the work-item list, changing or removing an account's phone number, and the public read of the request-signing rules. `preferences` keeps watchlists, saved screens, token and address watches, `ui.view` and `money.safe` (unified safe money, upcoming bills and line dismissals, readable server-side by `svc-trade` and `svc-notify` through `preferences.safeMoneyFor`). Request signing itself is unchanged, and so are phone sign-in codes and email changes.
- `svc-campaigns` is retired (archived at `before-purge-2026-12-25`, project-state decision PR #5314) and no longer calls `svc-identity`.
- `svc-pay` is retired (archived at `before-purge-2026-12-25`, project-state decision PR #5314 / #5610, `project-state#5641`) and no longer participates in account closure (`IDENTITY_CLOSURE_PAY_URL` removed).
- `operationAdmission.decide` is owner-only (svc-trade or svc-pay); the owning service must drain pending requests before committing a local restriction. Decisions are immutable: `resolve_or_cancel` returns the prior decision or a tombstone that blocks a delayed first grant, and after a freeze a grant resolves only its original payload.
- Governed action types are approved under owner rows in `IDENTITY_ACTION_APPROVAL_POLICIES`, read at boot (a changed row refuses older requests `action_approval.policy_changed`).
- Signing-key rotation (I-signin-sessions-31) is founder-only with four-eyes approval; configure the same key ring in other services before rotating.
- `accountControls.currentAuthority` snapshots expire within five seconds; consumers must enforce the returned expiry and never cache enabled operator entitlements.

## Founder controls

Set `IDENTITY_FOUNDER_NITRO_USER_ID` and `IDENTITY_FOUNDER_PHANTOM_USER_ID` to two distinct active users with verified TOTP or WebAuthn, or controls stay unconfigured. The first verified pair is pinned in Postgres; env changes cannot replace it. Enrolment before pinning uses `pnpm --filter @intafaced/svc-identity founder:invites` and `auth.registerFounder`; once pinned the door is shut for good. Restore only reactivates the user: revoked sessions, API keys and sub-accounts stay revoked.

## Events

Publishes `intafaced.identity.user.created`, `intafaced.identity.kyc.approved` and `intafaced.identity.rank.updated` (on rank change only, not per XP award). Consumes `intafaced.identity.xp.earned`.

## Ledger

Holds no balances and never calls svc-ledger. A partner's commission is recorded as held (`ledger.custody_layer_off`), and nothing pays it: the payout went to a customer's balance, so it left the code (project-state decision PR #5488; it waits in git at the tag `before-purge-2026-12-22`). `POST /internal/affiliates/accrue` walks the tree only under owner-published law (D26-P1-O2): unset is `affiliate.accrual.rates_unset`, and a call can't bring its own rates.

`awardXp` locks the user's `rank_state` row `FOR UPDATE` before any write; inserting the XP event first made concurrent awards abort each other.

A key-signed service call that fails is never retried against a secret (`crates/svc-ledger/CALLER-BINDING.md`).
