# svc-identity

One account, one verification, one rank (§4.1). Owns accounts, credentials, sessions, KYC state and the rank graph. It is the only writer to `rank_state`: other modules emit XP (`rank.awardXp` or the bus) and read perks. It publishes a perk table and does not decide what a rank is worth; svc-trade reads `feeDiscountBps`, svc-p2p `p2pLimitMultiplier`.

## API

Procedures are the router in `src/`. What the code does not state:

- Owner settings with NO DEFAULT refuse when blank: `IDENTITY_KYC_REJECT_REASONS` (`kyc.reason_codes_unset`), `IDENTITY_KYC_CAPABILITIES_BY_LEVEL` (unset grants none), `IDENTITY_KYC_POA_MAX_AGE_DAYS`, `IDENTITY_TRADING_RESTRICTION_REASONS`, `IDENTITY_KYC_CAPABILITY_REASONS`, `IDENTITY_HANDLE_CHANGE_MAX`, `IDENTITY_SUB_ACCOUNT_FEATURES`, the password-reset and email-confirm settings (`auth.reset_unwired`, `auth.email_confirm_unwired`), `IDENTITY_FLOW_SUBJECT_KEY`, `IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX`. `IDENTITY_MAX_SUB_ACCOUNTS` blank refuses `auth.sub_account_cap_unset`; owner-explicit 25 is allowed. KYC denial limits (`IDENTITY_KYC_MAX_DENIALS`, `_DENIAL_WINDOW_HOURS`, `_LOCKOUT_HOURS`) are set together; unset is no limit.
- KYC: `kyc.submit` grants nothing and accepts only `tier` + `jurisdiction`; `provider_ref` is never client-written (PII side channel) and never returned. Approval grants custodial access, needs `admin:compliance` + MFA, and nobody reviews their own KYC (`auth.kyc_self_review`). There is no verification-provider integration; approval is an operator action on `kyc_records`.
- Zero-KYC follows custody (§22): `checkAccess` short-circuits before any tier is read for a non-custodial `protocol` module. Nothing here may gate such a surface. Deposit has no KYC on the payee.
- Trading checks `kyc.tradingChecks.read/run` (J-cex-spot-01 #3, OWNER 258 (4)): sanctions screening against `IDENTITY_SANCTIONS_PERSONS_LIST` (unset refuses `kyc.screening_list_unset`; a TEST list refuses outside `APP_ENV` dev or test). Clear grants `trade_crypto` only (token keeps `tier` none, carries `trd`, read only by trading gates); a hit is a pending record for compliance, nothing granted, answered `held`.
- KYC documents sit AES-256-GCM sealed under `IDENTITY_KYC_DOC_KEY`; no user procedure returns document bytes; reads are principal-bound. Without the key the vault refuses closed. `users.totp_secret` is sealed under `IDENTITY_TOTP_SECRET_KEY` (32-byte base64 or 64-char hex); prod boot refuses without it.
- `auth.stepUp` (TOTP, recovery code or passkey) issues a five-minute `trade:withdraw` token bound to the asking session; an account with no second factor is `auth.mfa_not_enrolled` (FORBIDDEN, so the client sends the user to enrolment).
- `webauthn.authOptions` answers every identifier alike: unknown or passkey-less accounts get decoy credential ids derived from the access-token secret; `authVerify` refuses them as a wrong signature and names a frozen or closed state only after the passkey verified.
- Refresh reuse revokes every session of the user. That revocation is committed in a separate statement outside the detecting transaction; throwing inside would roll it back and the thief's replay would revoke nothing.
- Key creation, allowlist widening, rotation and secret reveal need a fresh second factor (`factorProof`, within five minutes); revoking never does. API-key and sub-account callers cannot take these actions.
- API keys cannot carry `trade:withdraw`, `admin:treasury`, `bank:card` (`INTERACTIVE_ONLY_SCOPES`, also a DB CHECK) or `agents:execute` (`PERSON_ONLY_SCOPES`; running an agent spends the person's own money, OWNER 107). `pay:payout` only through `auth.stepUpPay` (D-145). `support:lookup` and `campaigns:ops` sit in the same CHECK. `create` also refuses `trade:write`, `copy:lead`, `copy:follow`.
- `compliance.unfreezeIdentity` thaws the user only; it does not un-revoke keys or books. Sub-account delete is soft-disable and moves no money.
- Self-freeze (I-account-lifecycle-08) revokes every session and key; other services read `GET /internal/self-freeze/:userId`. Not wired: the mailed code for the in-session freeze, the `identity.security.self_frozen` event, money services refusing on it, the password-reset refusal.
- A standing customer instruction grants only for an active, unfrozen user, only to the authenticated trade owner, for one `order.place`. Under the founder trading restriction identity cancels every fresh svc-trade operation (`trade.account_restricted`) except a svc-trade-armed reduce-only stop or take-profit. `ownerService` is a label, not proof: svc-trade must accept the call only from an authenticated svc-bank.
- Passwords: 12 characters minimum, no composition rules. argon2id, scrypt fallback (N=2^15, r=8 needs raising Node's default `maxmem`); production refuses to boot without argon2id (`assertArgon2Available()`). Unknown accounts are compared against a real hash so timing does not reveal them. Handles are citext.
- `IDENTITY_BREACHED_PASSWORDS_FILE`: SHA-1 digests, one per line, read once at boot; an unreadable file stops boot; sign-in is never screened.
- Signed-out recovery: `auth_flows` + `mail_outbox`; every address gets the same `{accepted:true}`. `IDENTITY_MAIL_TRANSPORT=local-outbox` works only when `APP_ENV` is `dev` or `test`; no mail provider is configured.
- Wrong-password lockout (`src/auth/attempt-lockout.ts`; apply `drizzle/0027_auth_attempt_lockouts.sql`, boot refuses without `auth_attempts`): 10 wrong passwords in 15 minutes or 5 wrong TOTP/recovery codes in 10 minutes lock the account 15 minutes (`auth.too_many_attempts`, 429); 20 consecutive wrong codes lock the 2FA step 24 hours.
- Trusted devices: a service reads `GET /internal/trusted-devices/:userId/:deviceId` (svc-bank only) at the moment it acts; the token's `dev` claim does not prove the device is still trusted. Wallet signatures: `/internal/wallet-signatures/verify` (svc-token only).
- Org procedures: admin seats and admin grants need a second distinct admin; self-approval refuses. `createDmaHierarchyProduct` refuses while owner hierarchy law is unpublished (`identity.dma.hierarchy_law_unset`).
- `accountControls.currentAuthority` snapshots expire within five seconds; consumers must enforce the returned expiry. `IDENTITY_WS_AUTHORITY_SECRET` and `IDENTITY_EDGE_AUTHORITY_SECRET` are distinct from the generic and admission keys and each other; each public process supplies its own as `IDENTITY_OWNERSHIP_SECRET`.
- `operationAdmission.decide` is owner-only (svc-trade or svc-pay), needs `IDENTITY_TRADE_ADMISSION_SECRET` / `IDENTITY_PAY_ADMISSION_SECRET` (at least 32 characters, distinct from each other and the generic key; apply `drizzle/0026_operation_identity_decisions.sql`). The owning service must drain pending requests before committing a local restriction; an uncertain network outcome keeps the pending marker. A grant resolved after a freeze recovers only its original payload.
- Governed action types (`ops.ledger.reverse`, `ops.ledger.adjust`) are approved under owner rows in `IDENTITY_ACTION_APPROVAL_POLICIES` (NO DEFAULT; read from the environment at boot, so a changed row takes effect after restart and refuses older requests `action_approval.policy_changed`). Missing or unreadable row refuses `action_approval.policy_unset`.
- Signing-key rotation (I-signin-sessions-31): `authKeys.rotate` / `removeOld` are founder-only with a four-eyes approval; keys live in the host environment (`JWT_ACCESS_SECRET` is id `legacy`; more in `IDENTITY_AUTH_KEYS` as `id:secret,...`). Other services verify with their own secret, so configure the same ring there before rotating; a refresh inside the ten-second grace window across a rotation asks for a new sign-in; TOTP and refresh-hash key rotation is not built.
- `REGISTRATION_OPEN=false` closes registration (§11: drop IV opens it fully). `REGISTRATION_EMAIL_ALLOWLIST` opens it to listed addresses only; a non-address value fails boot.

## Founder controls

Apply `drizzle/0025_founder_controls.sql` first. Set `IDENTITY_FOUNDER_NITRO_USER_ID` and `IDENTITY_FOUNDER_PHANTOM_USER_ID` to two distinct active users with verified TOTP or WebAuthn; otherwise controls stay unconfigured (`/ready` `founderControls.configured`). The first verified pair is pinned in Postgres: changing the env IDs cannot replace it and a restart cannot restore revoked operator entitlement.

Enrolment before the pair is pinned (apply `drizzle/0028_founder_invites_used.sql`): run `pnpm --filter @intafaced/svc-identity founder:invites` on a trusted machine. It prints two single-use codes and the two lines to configure, `IDENTITY_FOUNDER_INVITE_HASHES` and `IDENTITY_FOUNDER_INVITE_EXPIRES_AT` (72 h out); it touches no network, file or database. Give each code to one founder over a separate channel. The founders register through `auth.registerFounder` while public sign-up stays closed. Once the pair is pinned the door is shut for good.

Account changes (`accountControls.change`, freeze, unfreeze, `disableUser`) take the strict command shape; either founder acts independently through an active MFA interactive session; admin scopes, API keys and services cannot. Restore cannot reopen closed accounts or revive sessions, keys or sub-accounts. `accountControls.operatorEntitlement` and `serviceOperatorEntitlement` describe authority at query time only: callers must reject invalid or timed-out answers and never cache enabled results. The service variant answers only svc-trade, svc-pay or svc-ops.

## Events

Publishes `intafaced.identity.user.created`, `intafaced.identity.kyc.approved` and `intafaced.identity.rank.updated`. `rank.updated` fires on rank change only, not per XP award (every module caches perks).

Consumes `intafaced.blueprint.blueprint.created` / `.deleted` and `intafaced.identity.xp.earned` from every module. Dedupe is `ON CONFLICT (idempotency_key) DO NOTHING` on `xp_events`; the producers' key namespaces (`p2p:*`, `trade.order.xp:*`) do not collide with `identity.*`.

## Ledger

Holds no balances. Sub-account revoke never posts or sweeps.

Affiliate payout is the one ledger write path: with `LEDGER_URL` set and owner-published tiers (`IDENTITY_AFFILIATE_ACCRUAL_TIERS_JSON`, D26-P0-02; rates are set by the owner on the host), `affiliates.payout` names `sweepFeesToRewards` then `rewardPay` on svc-ledger's `postRecipe` door and the ledger builds each post; identity holds no raw `post`. Without a ledger client it refuses (`affiliate.payout.ledger_unwired`). A beneficiary that is frozen, closed or unknown refuses the whole payout before any post. Durable `affiliates.accrue` walks the tree only under owner-published law (D26-P1-O2): unset is `affiliate.accrual.rates_unset`, per-call tiers are `affiliate.accrual.invent_refused`; dry-run may simulate.

## Concurrency

`awardXp` locks the user's `rank_state` row `FOR UPDATE` before any write, at READ COMMITTED. Inserting the XP event first made concurrent awards abort each other.

## Service keys

With `S2S_AUTH_MODE`, `S2S_KEYRING`, `S2S_SIGNING_KID` and `S2S_SIGNING_KEY` set, every internal door names its caller from its own service key (`dual`: key or shared secret; `keypair`: key only), and identity's outgoing calls (ledger, svc-pay, svc-bank, svc-trade, svc-p2p) are signed with its own key. A key-signed call that fails is never retried against a secret. Unset, the shared secret works as before. The per-purpose secrets stay for shared-secret callers. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.

## Running it

```bash
docker compose up -d
pnpm --filter @intafaced/svc-identity db:migrate
pnpm --filter @intafaced/svc-identity test
pnpm --filter @intafaced/svc-identity dev
```

The Postgres suite skips when Postgres is unreachable.
