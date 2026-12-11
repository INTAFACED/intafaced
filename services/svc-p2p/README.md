# svc-p2p

**Peer-to-peer trading with escrow (§6.2).** Maker/taker fiat trades with ledger-backed escrow, moderated disputes and a reputation record feeding the XP graph.

- It holds no balances: `p2p_trades.amount` is the locked quantity, value lives in svc-ledger's `escrow` account kind. The seller's payment instrument is the only personal data; disclosed only while escrow is held, and an unlogged disclosure cannot happen.
- Decide, then post: the decision is committed to `p2p_trades.resolution` before the ledger post; `sweepSettlements()` re-posts rows with `resolved_at IS NOT NULL AND settled_at IS NULL`.
- Re-drive, don't interrogate: "did the lock post?" is answered by calling `escrowLock` again. The ledger client has no raw `post`.
- A `created` trade has an uncertain lock. Only a complete HTTP 400 `ledger.insufficient_funds` on the first durably claimed attempt, with matching shortage and a verified balance lookup, permits a void. Transport errors, timeouts or incomplete acknowledgements keep it uncertain. Refund is unreachable from `created`. The attempt is committed in its own transaction before every remote lock request; the 15,000 ms HTTP budget is not a business deadline, and an abort is not proof the ledger did nothing.
- Legacy trades with a NULL terms claim refuse escrow actions and payment-detail disclosure (`p2p.escrow_terms_unproven`).
- `disputed` never terminates on a clock: past its SLA it escalates and the escrow does not move; `p2p_trades_disputed_needs_ruling_trg` requires a resolved dispute by a non-`system:` moderator. `fiat_sent` never auto-releases; its clock opens a dispute. Auto-ruling is forbidden.
- `P2P_TRADING_ENABLED=false` stops new offers and takes only; release, refund, dispute resolution and both sweeps keep running.
- The fee comes out of the escrowed amount in the release post, never a second post; no fee on a refund. Money crosses the API as decimal strings.
- Counter down migrations refuse to erase unresolved history from claimed `created` trades.

## Trade state machine

Source: `src/state.ts`. Funds that hold escrow (`ESCROW_HOLDING_STATUSES`) are exactly the states where the seller's destination is disclosed to the buyer.

| State       | Deadline                | Clock                                  |
| ----------- | ----------------------- | -------------------------------------- |
| `created`   | owner-published integer | re-drive the lock, then refund or void |
| `escrowed`  | owner-published integer | refund                                 |
| `fiat_sent` | owner-published integer | open a dispute                         |
| `disputed`  | owner-published integer | escalate and re-arm                    |

The four clocks are owner-published integers; a blank env throws `p2p.escrow_deadline_unset`, `p2p.payment_deadline_unset`, `p2p.release_deadline_unset` or `p2p.dispute_sla_unset`. The payment and release clocks keep a 60-second floor. `P2P_SWEEP_INTERVAL_SECONDS` and `P2P_INSTRUMENT_RETENTION_DAYS` are owner-published too (blank refuses, never a default); retention must be at least the dispute SLA.

Crash: after the inventory reserve, before `escrowLock`, nothing is locked; `created` expires on the owner-published escrow clock and voids, or refuses when blank.

## API

Procedures and error codes are in `src/router.ts` and the contracts.

- `trades.get`/`trades.list` never carry a payment instrument; `instruments.list` returns headers only, no mask or fingerprint (a fingerprint is an oracle).
- `disputes.list`/`disputes.resolve` need `admin:compliance` or an id in `P2P_MODERATOR_USER_IDS`; API keys never rule on disputes (D-S-08). The `p2p:moderate` scope split is an owner sign-off and is not minted here.
- `instruments.*` changes need a fresh single-use confirmation (`stepUpApprovalId`). `trades.take` and `trades.confirmReceived` need one too, repeatable for ten minutes (D-145, fixed); a take's confirmation never covers a release. An API key never takes, releases or changes payment methods.
- Without the instrument key, `instruments.create` and `offers.create` refuse `p2p.instrument_kms_required`; no env unblocks plaintext. `details` is plain `jsonb`: envelope encryption needs an owner-gated key-management decision (Class X, `AGENTS.md`).
- `p2p.counterparty_unavailable` is one code for frozen, closed and unknown maker accounts so a taker learns nothing.
- Blank owner-published settings refuse `p2p.config_unset` naming the setting, never "no cap"; `P2P_FEE_BPS` unset refuses `p2p.fee_bps_unset`.
- No risk notice gates a take (owner decision 2026-10-27, until launch prep); `p2p.risk_acceptances` stays in the schema and `data.export`/`data.erase` cover it.
- The buying pause counts a rolling window; per-day counting waits for an owner decision.
- A `P2P_POSTING_THRESHOLDS` fiat with `minCompletionRatePct` refuses every advertiser with no finished order.
- The free-balance check at post is advisory: escrow locks per order at take.
- Floating ads need a market reference (`p2p.reference_price_unavailable`); no feed is wired, so they are refused outside a test stack.
- `trades.validatePayment` refuses `rail.bank` (no banking partner wired).
- Method ids compare case- and padding-insensitively (`methodIdKey`); exact comparison made offers nobody could take.
- `reputation.get` returns `p2p.public_profile_unwired` without `IDENTITY_URL`. Identity owns rank and the key/scope/revocation plane; svc-p2p stores neither.
- `GET /internal/escrow-integrity` returns 500 on drift. Three sweeps (timeout, settlement, retention) start before the HTTP listener.
- Internal GET doors and the closure check use service keys when `S2S_AUTH_MODE`, `S2S_KEYRING` and the signing pair are set; a failed key-signed call is never retried on the shared secret. Setup: `crates/svc-ledger/CALLER-BINDING.md`.

### Payment instruments

- The method registry (`payment_method_schemas`) ships empty; no methods or field names are seeded, and an unregistered market refuses instruments.
- Disclosure to the buyer only in `escrowed`, `fiat_sent`, `disputed`. A moderator sees it only while a dispute is open, logged as `viewer_role = 'moderator'`, deliberately. Every refusal is `NOT_FOUND`, never `FORBIDDEN`.
- The reveal is one SQL statement joining the `SELECT` to a data-modifying CTE that writes the access-log row; keep it one statement. A refusal's log write is the one best-effort write (a raise would be an existence oracle).
- Removal nulls `details`; a closed trade's snapshot is purged after `P2P_INSTRUMENT_RETENTION_DAYS` (blank refuses, never 90d). Where a market imposes its own retention rule, that rule wins.
- Residual risk, unsolved: a genuine taker can collect account details from many sellers.

### Export and erasure (§0.9)

`data.erase` refuses while any trade is open or unsettled, and no kept-reason may be the word "compliance". Settled trades are retained, not pseudonymised; that needs the owner's answer on how long a settled trade must stay attributable. svc-p2p subscribes to no events, so no account-deletion signal reaches it.

## Events

Subjects are in `packages/events`; `intafaced.p2p.dispute.resolved` carries `automatic` always `false`. Every publish carries a business idempotency key; svc-identity's XP dedupe relies on it. Consumes nothing.

## Ledger

Recipes `escrowLock`, `escrowRelease` and `escrowRefund` live in `packages/ledger-client`; their business keys (`p2p.escrow.<lock|release|refund>:<tradeId>`) are never overridden.

## Not built

`chat_thread_id` is a column for a future chat with no API field; rank fee discounts and `p2pLimitMultiplier` belong to identity.
