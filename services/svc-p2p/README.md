# svc-p2p

**Peer-to-peer trading with escrow.** Maker/taker fiat trades whose coins a contract on the chain holds, moderated disputes and a reputation record.

- No balances and no ledger: INTAFACED holds no customer coins, so an order without the escrow contract refuses `p2p.ledger_escrow_off` (`project-state decision PR #5488`). `p2p_trades.amount` is the size of the deal. The seller's payment instrument is the only personal data, disclosed only while escrow is held, never unlogged. A trade freezes the seller's destination at take, so a later edit or removal cannot redirect the buyer mid-trade (account-swap scam).
- The contract decides and this service follows: `attachContractDeal` accepts only a deal that carries exactly the order's terms, `syncContractDeal` moves the order to what the chain says. Paying, releasing, cancelling a funded order and opening a dispute happen on the contract, from the person's own wallet; those doors here refuse `p2p.escrow_contract_held`.
- NULL terms claim (legacy): escrow actions and disclosure refuse `p2p.escrow_terms_unproven`.
- `disputed` never terminates on a clock: past its SLA it escalates and escrow does not move; `p2p_trades_disputed_needs_ruling_trg` requires a resolved dispute by a non-`system:` moderator. `fiat_sent` never auto-releases. Auto-ruling is forbidden.
- `P2P_TRADING_ENABLED=false` stops new offers and takes only; following a contract, dispute resolution and both sweeps keep running.
- A contract order carries no fee. Money crosses the API as decimal strings.

## Trade state machine

Source: `src/state.ts`. The seller's destination is disclosed to the buyer only in the states of `DISCLOSABLE_STATUSES` (`src/instrument-service.ts`).

| State       | Deadline                | Clock                                  |
| ----------- | ----------------------- | -------------------------------------- |
| `created`   | owner-published integer | void: the seller never funded the deal |
| `escrowed`  | the contract's own      | none here: the contract refunds        |
| `fiat_sent` | owner-published integer | none here: a party opens a dispute     |
| `disputed`  | owner-published integer | escalate and re-arm                    |

The four clocks are owner-published integers; a blank env throws `p2p.escrow_deadline_unset`, `p2p.payment_deadline_unset`, `p2p.release_deadline_unset` or `p2p.dispute_sla_unset`. The payment and release clocks keep a 60-second floor. `P2P_SWEEP_INTERVAL_SECONDS` and `P2P_INSTRUMENT_RETENTION_DAYS` are owner-published too (blank refuses, never a default); retention must be at least the dispute SLA.

A crash after the inventory reserve holds nobody's coins: `created` expires on the escrow clock and voids.

## API

Procedures and error codes: `src/router.ts`.

- `trades.*` never carry a payment instrument; `instruments.list` returns headers only (a fingerprint is an oracle).
- `disputes.list`/`disputes.resolve` need `admin:compliance` or an id in `P2P_MODERATOR_USER_IDS`; API keys never rule on disputes (D-S-08). A contract order's ruling always needs a second person, and closes the order only once two support judges have signed it on the chain (`disputes.contractRuling`; `docs/adr/2026-08-08-sovereign-p2p-escrow.md`). The `p2p:moderate` scope split is an owner sign-off, not minted here.
- `instruments.*` changes need a fresh single-use confirmation (`stepUpApprovalId`). `trades.take` and `trades.confirmReceived` need one too, repeatable for ten minutes (D-145, fixed); a take's confirmation never covers a release. An API key never takes, releases or changes payment methods.
- Without the instrument key, `instruments.create` and `offers.create` refuse `p2p.instrument_kms_required`; no env unblocks plaintext. `details` is plain `jsonb`: envelope encryption needs a key-management decision of the owner's (`AGENTS.md`, floor 7).
- `p2p.counterparty_unavailable` covers frozen, closed and unknown maker accounts alike.
- Blank owner-published settings refuse `p2p.config_unset` naming the setting, never "no cap"; `P2P_FEE_BPS` unset refuses `p2p.fee_bps_unset`.
- No risk notice gates a take (owner decision 2026-10-27, until launch prep); `p2p.risk_acceptances` stays in the schema and `data.export`/`data.erase` cover it.
- The buying pause counts a rolling window; per-day counting waits for an owner decision.
- A `P2P_POSTING_THRESHOLDS` fiat with `minCompletionRatePct` refuses every advertiser with no finished order.
- Floating ads need a market reference (`p2p.reference_price_unavailable`); no feed is wired, so they are refused outside a test stack. `trades.validatePayment` refuses `rail.bank`.
- Method ids compare case- and padding-insensitively (`methodIdKey`). Sell offers list only methods the maker has a live destination for; create refuses the rest.
- `reputation.get` returns `p2p.public_profile_unwired` without `IDENTITY_URL`. Identity owns rank and the key/scope/revocation plane.
- The two sweeps (timeout, retention) start before the HTTP listener.
- With `S2S_AUTH_MODE`, `S2S_KEYRING` and the signing pair set, internal GET doors and the closure check use service keys; a failed key-signed call is never retried on the shared secret. Setup: `crates/svc-ledger/CALLER-BINDING.md`.

### Payment instruments

- `payment_method_schemas` ships empty; an unregistered market refuses instruments.
- Disclosure to the buyer only in `escrowed`, `fiat_sent`, `disputed`. A moderator sees it only while a dispute is open, logged as `viewer_role = 'moderator'`, deliberately. Every refusal is `NOT_FOUND`, never `FORBIDDEN`.
- The reveal is one SQL statement joining the `SELECT` to a data-modifying CTE that writes the access-log row; keep it one statement. A refusal's log write is the one best-effort write (a raise would be an existence oracle).
- Removal nulls `details`; a closed trade's snapshot is purged after `P2P_INSTRUMENT_RETENTION_DAYS` (blank refuses, never 90d). A market's own retention rule wins.
- Residual risk, unsolved: a genuine taker can collect account details from many sellers.

### Export and erasure

`data.erase` refuses while any trade is open or unsettled, and no kept-reason may be the word "compliance". Neither export nor erase takes a `userId`: the caller is always the subject. Settled trades are retained, not pseudonymised; that needs the owner's answer on how long a settled trade must stay attributable. No event reaches svc-p2p, so no account-deletion signal does either.

## Events

Subjects: `packages/events`; `intafaced.p2p.dispute.resolved` carries `automatic` always `false`. Every publish carries a business idempotency key (svc-identity's XP dedupe relies on it). Consumes nothing.
