# svc-p2p

**Peer-to-peer trading with escrow (§6.2).** Maker/taker trades in fiat currencies with ledger-backed escrow, moderated disputes and a reputation record that feeds the XP graph (§6.2 → §4.1).

It holds no balances: `p2p_trades.amount` is the locked quantity, written once; the value lives in svc-ledger's `escrow` account kind, and `escrowIntegrity()` compares the two. It does hold the seller's payment instrument, the only personal data here: it is disclosed only while the escrow it is attached to is held, and a disclosure that is not logged cannot happen.

## Invariants

- Locked funds always reach exactly one terminal state, even if the process dies mid-instruction.
- Decide, then post: the terminal decision is committed to `p2p_trades.resolution` before the ledger post that acts on it. A crash leaves funds late, not stranded: `sweepSettlements()` re-posts rows with `resolved_at IS NOT NULL AND settled_at IS NULL`. Every recipe is keyed on the trade id.
- Re-drive, don't interrogate: "did the lock post?" is answered by calling `escrowLock` again (business key `p2p.escrow.lock:<tradeId>`; the ledger checks idempotency before funds). svc-p2p's ledger client has no raw `post`, only `postRecipe` and the `balance` read.
- A trade in `created` has an uncertain lock. Only a complete, structured HTTP 400 `ledger.insufficient_funds` on the first durably claimed attempt, whose shortage matches the posted credit and whose balance lookup verifies the account, permits a void. Transport errors, timeouts, failed commits or incomplete acknowledgements keep the intent uncertain and publish no escrow event. Refund is unreachable from `created`.
- The possible attempt is committed in its own transaction before every remote lock request. The ledger HTTP client has a 15,000 ms transport budget; it is not an escrow or business deadline, and an abort is not proof the ledger did nothing.
- New trades claim their complete terms before the first ledger intent; terms, payment destination, decision and ruling never change afterwards. Upgraded legacy trades keep a NULL claim and refuse escrow actions and payment-detail disclosure with `p2p.escrow_terms_unproven`.
- Counter down migrations refuse to erase unresolved history from claimed `created` trades; the runner executes each down and its tracking-row deletion in one transaction, and 0014 holds an exclusive table lock through its DDL. Direct callers must use the same transaction contract.
- Post acknowledgements need nonblank transaction ID and hash strings plus a valid canonical ISO timestamp; no ID or hash format is inferred.
- `disputed` never terminates on a clock. Past its SLA the dispute escalates (`escalated_at`, count up, deadline kept so the queue stays most-overdue-first, the trade's `deadline_at` re-arms on `P2P_DISPUTE_ESCALATION_RECHECK_SECONDS`) and the escrow does not move. `p2p_trades_disputed_needs_ruling_trg` refuses terminating a disputed trade unless the dispute is `resolved` and attributed to a non-`system:` moderator id. The old 7-day `backstop_resolve` auto-refund was removed.
- `fiat_sent` never auto-releases; its clock opens a dispute.
- The kill-switch `P2P_TRADING_ENABLED=false` stops new offers and takes only. Release, refund, dispute resolution and both sweeps keep running.
- The fee comes out of the escrowed amount in the release post (`buyerReceives + fee == amountLocked`), never as a second post. No fee on a refund.
- Business idempotency keys, never random uuids, on every ledger post and publish (`p2p.escrow.release:<tradeId>`).
- Money crosses the API as decimal strings, including the fiat leg. The fiat leg is quantised to the registry's minor units at take and `fiat_amount` is frozen. Currencies are config in `packages/config/src/fiat.ts`; this service has no currency table.

## Trade state machine

Six states (§6.2 enum): `created`, `escrowed`, `fiat_sent`, `disputed`, `released`, `cancelled`. `resolution` is `released`, `refunded` or `voided` (never locked, nothing moved). Source: `src/state.ts`.

| State       | Holds escrow? | Deadline                | What the clock does about it                                  |
| ----------- | ------------- | ----------------------- | ------------------------------------------------------------- |
| `created`   | not provably  | owner-published integer | re-drive the lock, then refund or void                        |
| `escrowed`  | yes           | owner-published integer | **refund**                                                    |
| `fiat_sent` | yes           | owner-published integer | **open a dispute**, never auto-release                        |
| `disputed`  | yes           | owner-published integer | **escalate and re-arm**, nothing moves without a human ruling |
| `released`  | no            | none                    | terminal                                                      |
| `cancelled` | no            | none                    | terminal                                                      |

The four clocks are owner-published integers: `index.ts` installs only `publishedEscrowDeadlineSeconds`, `publishedPaymentDeadlineSeconds`, `publishedReleaseDeadlineSeconds` and `publishedDisputeSlaSeconds`. A blank env throws `p2p.escrow_deadline_unset`, `p2p.payment_deadline_unset`, `p2p.release_deadline_unset` or `p2p.dispute_sla_unset`. The payment and release clocks keep a 60-second floor. The sweep interval `P2P_SWEEP_INTERVAL_SECONDS` and `P2P_INSTRUMENT_RETENTION_DAYS` are owner-published too: blank refuses, never a default. Retention must be at least the dispute SLA.

The states that hold escrow (`escrowed`, `fiat_sent`, `disputed`, i.e. `ESCROW_HOLDING_STATUSES`) are exactly the states in which the seller's payment destination is disclosed to the buyer.

Crash rows, none strands funds:

| Crash point                                        | Outcome                                                                                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| after the inventory reserve, before `escrowLock`   | nothing locked; `created` expires on the owner-published escrow clock and voids, or refuses when that clock is blank (`p2p.escrow_deadline_unset`) |
| after `escrowLock`, before the row says `escrowed` | the sweep re-calls `escrowLock` (idempotent), then refunds                                                                                         |
| after the resolution is recorded, before the post  | `sweepSettlements()` re-posts; `last_settle_error` names a failing post                                                                            |
| after the post, before `settled_at`                | re-post is idempotent, the stamp is retried                                                                                                        |
| concurrent release/refund                          | both take the trade row lock; the loser sees a terminal status and posts nothing                                                                   |

## API

tRPC in `src/router.ts`; every procedure is `scopedProcedure(scope, { module: 'p2p' })`, so the jurisdiction matrix (§7) and tiered verification (§22) come from `module: 'p2p'`, not from a check in this service. The router and the contracts hold the procedure and error-code lists.

- `trades.get` and `trades.list` never carry a payment instrument. `trades.paymentInstrument` is the only buyer path, and `instruments.list` returns headers only, no values, mask or fingerprint (a fingerprint is an oracle for guessed account numbers).
- `disputes.list` and `disputes.resolve` need a human: `admin:compliance` or a natural-person id in `P2P_MODERATOR_USER_IDS`. An empty allowlist returns `p2p.moderation_unreachable`. API keys, including those of allowlisted moderators or holders of `admin:compliance`, never rule on disputes (D-S-08). `/health` and `disputes.open` disclose `moderationConfigured`; the allowlist is not a live probe. The `p2p:moderate` scope split is an owner sign-off and is not minted here.
- `instruments.create`, `update` and `remove` each need a fresh confirmation (`stepUpApprovalId`; scope `p2p.step_up.instruments.change`, SHA-256 of the saved details), consumed once, with no window. `trades.take` and `trades.confirmReceived` need one too, and a session may repeat that action for ten minutes (the D-145 window, fixed); a take's confirmation never covers a release. An API key never takes, releases or changes payment methods.
- Without the instrument key, `instruments.create` and `offers.create` refuse `p2p.instrument_kms_required`.
- `trades.take` checks, before reserving or locking anything: confirmed contact, the maker's account state (`p2p.counterparty_unavailable`, one code for frozen, closed and unknown so a taker learns nothing), take limits, buying pause, requirements, destination. A retry of a take that already placed is `p2p.trade_exists`.
- Blank owner-published settings refuse with `p2p.config_unset` naming the setting, never "no cap" (`P2P_ACTIVE_ORDER_CAP`, `P2P_PAIR_LIMITS`, `P2P_BUYER_CANCEL_LIMIT`, `P2P_BUYER_CANCEL_WINDOW_HOURS`, `P2P_REMIND_WAIT_SECONDS`, `P2P_REMIND_MAX`, `P2P_ADVERTISER_TERMS_VERSION`, `P2P_AD_MAX_METHODS`, `P2P_POSTING_THRESHOLDS`, `P2P_OFFER_EDITS_PER_DAY`, `P2P_SHARE_LINK_MAX_SECONDS`). `P2P_FEE_BPS` unset refuses `p2p.fee_bps_unset`. `P2P_OFFER_MAX_*` is unset (no numeric ceiling) until an operator sets a decimal or `unlimited`.
- No risk notice gates a take (owner decision 2026-10-27, until launch prep). The `p2p.risk_acceptances` table stays in the schema; `data.export` and `data.erase` list and delete its rows.
- The buying pause counts a rolling window. Per-day counting would let a buyer cancel up to twice the limit around midnight, so it waits for an owner decision.
- A `P2P_POSTING_THRESHOLDS` fiat that sets `minCompletionRatePct` refuses every advertiser with no finished order, so publish it only where that is meant. The rate is judged exactly on counts.
- The free-balance check at post is advisory: nothing is reserved, escrow locks per order at take, so two sell ads may promise the same balance.
- A floating ad needs a market reference at post (`p2p.reference_price_unavailable`). No market feed is wired in this build, so floating ads are refused outside a test stack. A test stack may set `LOCAL_TEST_P2P_REFERENCE_PRICES` (JSON `{"USDT/EUR": "0.92"}`) or the TEST reference door (`LOCAL_TEST_P2P_REFERENCE_DOOR=on`); both refuse to start outside an explicit dev or test process.
- `P2P_AD_CONTENT_RULES` is a JSON object of rule class to phrases; refusals name the class, never the phrase.
- Payment validation has no banking partner wired: `trades.validatePayment` refuses `rail.bank`.
- An operator switches a payment method off only through `instruments.methods.setEnabled` with a reason; the reason is part of the two-person approval's payload hash.
- A method's id is compared case- and padding-insensitively (`methodIdKey`): an offer's `methods` are the maker's own strings, an instrument's `method_id` is normalised, and an exact comparison made offers nobody could take.
- Sell offers list only methods with a live destination; creation refuses others.
- `reputation.get` names the other side through identity's `/internal/handle/:userId` when `IDENTITY_URL` is set; otherwise `p2p.public_profile_unwired`. `memberSince` stays null.
- The merchant programme tables, transitions and offer-ceiling mechanism are here; identity is the only key/scope/revocation plane and the edge the only throttle plane, and svc-p2p stores neither. Every identity-issued P2P key request re-reads current standing; only `approved` proceeds.

HTTP (`src/index.ts`): `GET /health`, `GET /ready`, `GET /internal/escrow-integrity` (drift returns 500), `GET /internal/reputation/:userId` (not a `p2pLimitMultiplier`; identity owns rank), `GET /internal/moderation-backlog`.

Three sweeps start before the HTTP listener: timeout (resolves trades past deadline), settlement (posts decided resolutions; failures stamp `last_settle_error`, read by `ops.lateSettlements`) and retention (wipes payment details off closed trades past `P2P_INSTRUMENT_RETENTION_DAYS`).

## Payment instruments

- The method registry (`payment_method_schemas`) ships empty and stays empty until an operator with `admin:compliance` registers a market's requirements. No guessed methods or field names are seeded; an unregistered market refuses instruments. An exact country beats `*` and never falls back past it. Undeclared fields are refused, not dropped.
- One active destination per `(owner, method, currency)` (partial unique index). The seller is resolved from the trade (on a `buy` offer the seller is the taker). Rotation is remove, then add.
- Disclosure: the buyer sees it in `escrowed`, `fiat_sent` and `disputed` only. Not in `created`, not after `released` or `cancelled`. The owner reads their own through `instruments.reveal` or `revealMasked`, logged. A moderator sees it only while a dispute on that trade is open, logged as `viewer_role = 'moderator'`; this is deliberate, since a human ruling on "I paid" needs the account. Every refusal is `NOT_FOUND`, never `FORBIDDEN`, so a stranger learns nothing.
- `trade_payment_instruments` freezes the destination in the same transaction that creates the trade, so editing or removing the instrument cannot swap the account mid-trade.
- The reveal is one SQL statement joining the details `SELECT` to a data-modifying CTE that writes the access-log row; keep it one statement. `instrument_access_log` is append-only by trigger. A refusal's log write is the one best-effort write (a raise would be an existence oracle); a failure is recorded on the span as `intafaced.swallowed_failure`.
- Removal nulls `details` in the same statement that sets `status = 'removed'` (`payment_instruments_details_ck`); the header and `fingerprint` stay. `instruments.reveal` is the owner's export, so it must be done before removal. A closed trade's snapshot is purged after `P2P_INSTRUMENT_RETENTION_DAYS` (owner-published; blank refuses, never 90d): details nulled, fingerprint kept. Where a market imposes its own retention rule, that rule wins.
- Residual risk, not solved here: a genuine taker can collect account details from many sellers. Mitigations are the access log, offer minimums and reputation.
- Not encrypted at rest: `details` is plain `jsonb`. Envelope encryption needs an owner-gated key-management decision (Class X, `AGENTS.md`). Until then live `offers.create` refuses `p2p.instrument_kms_required`; no env unblocks plaintext. §13 socket: payment-instrument encryption at rest.

## Export and erasure (§0.9)

Neither `data.export` nor `data.erase` takes a `userId`; the caller is the subject. Export returns raw rows (including disputes filed about the caller) and instrument headers, not values (those come from `instruments.reveal`, which logs). `notCovered` names that path, svc-identity, svc-ledger and blueprint.

`data.erase` refuses while any trade is open or unsettled (svc-ledger holds the value). It returns a manifest of what it kept and why, and no reason may be the word "compliance". It erases reputation, offers never traded against, instrument details and payment details frozen on the caller's trades. It keeps offers traded against, settled trades, disputes and evidence, instrument rows minus details, and the access log. A counterparty's snapshot is never touched.

Settled trades are retained, not pseudonymised; that needs the owner's answer on how long a settled P2P trade must stay attributable. svc-p2p subscribes to no events, so no account-deletion signal reaches it.

## Events

Subjects are in `packages/events`. Publishes: `intafaced.p2p.offer.created`, `intafaced.p2p.escrow.locked`, `intafaced.p2p.escrow.released`, `intafaced.p2p.escrow.refunded`, `intafaced.p2p.trade.disputed`, `intafaced.p2p.dispute.resolved` (`automatic` is always `false`), `intafaced.p2p.trade.expired`, `intafaced.identity.xp.earned`.

Every publish carries a business idempotency key (`p2p.escrow.release:<tradeId>`, `p2p:trade.completed.seller:<tradeId>:<userId>`); a redelivered envelope finds the original, which svc-identity's XP dedupe relies on.

Consumes nothing. When svc-trade's mark-price surface lands it supplies the `ReferencePriceSource` for floating offers (§13 socket: cross-venue pricing).

## Ledger

Recipes `escrowLock`, `escrowRelease` and `escrowRefund` live in `packages/ledger-client`; this service adds none. Their business keys (`p2p.escrow.lock:<tradeId>`, `p2p.escrow.release:<tradeId>`, `p2p.escrow.refund:<tradeId>`) are not overridden: they make a retried release pay once, a re-driven lock reveal whether the original posted, and the settlement sweep safe to re-post.

## Not built

- `chat_thread_id` on `p2p_trades` is a column for a future chat product, with no API field or delivery. A UI showing "open trade chat" from this service alone is wrong.
- Rank fee discounts and `p2pLimitMultiplier`: identity owns rank; this service stamps `P2P_FEE_BPS` only.
- Auto-ruling is forbidden; disputes escalate and hold.

## Service keys (S2S v3)

With `S2S_AUTH_MODE`, `S2S_SIGNING_KID` and `S2S_SIGNING_KEY` set, calls to svc-ledger are signed with svc-p2p's own key and the ledger names the caller from it. `dual` also sends the shared secret; `keypair` the key signature only. Unset, the shared secret is used. The affiliate calls to identity still use the shared secret.

The internal GET doors (escrow integrity, moderation backlog, reputation) and the closure check name the caller from its service key when `S2S_AUTH_MODE`, `S2S_KEYRING` and the signing pair are set: `dual` accepts key and shared secret, `keypair` the key only. A key-signed call that fails is refused and never retried against the shared secret. The closure check still answers only svc-identity. `/trpc` names no service caller. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.

## Running it

```bash
docker compose up -d
pnpm --filter @intafaced/svc-p2p db:migrate
pnpm --filter @intafaced/svc-p2p test
```
