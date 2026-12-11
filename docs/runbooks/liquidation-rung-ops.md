# Runbook: liquidation rungs (svc-trade futures)

Code: `services/svc-trade/src/futures/liquidation-rungs.ts`. The ledger is the only book: nothing here edits `ledger.*`; a ledger movement is a posting through the operator door in [`INCIDENT-MONEY-PATH-RUNBOOK.md`](INCIDENT-MONEY-PATH-RUNBOOK.md). `trade.positions` is the mirror: hand-fix it to match the ledger, never the other way.
Rung states: `planned` -> `posted` -> `applied`; one whose loss is booked but whose row cannot be reconciled is `abandoned` and the position is parked until an operator marks it `resolved`. Alerts are error-level log lines (job `futures.liquidation`), not pages: no paging route exists, someone must watch.

## 1. Flags

`trade.liquidation_announce_failed`: a close committed but its bus announcement did not publish; retried each tick. Fix the bus. Other log names: see the sections below.

## 2. Release a parked position

Parked = latest rung (by `created_at`) is `abandoned`: not liquidated, trader refused close, margin withdrawal and leverage changes (409 `trade.position_under_review`); on an expired dated contract not settled either. Work these first.
Look: the position's rows in `trade.liquidation_rungs` and `trade.positions`, and in the ledger DB `ledger.accounts.balance` where `kind='collateral'`, `purpose='position:'||pid`, `owner_type='user'`. From the rung's postings (`futures.loss:liq:<pid>:rung:<rung_id>:loss`; closing: `futures.margin.release:<pid>:rung:<rung_id>`) work out the remaining size; margin equals the ledger balance.
Fix and release in ONE transaction:

```sql
BEGIN;
UPDATE trade.positions SET margin_current = :ledger_balance, size = :correct_size, updated_at = now()
 WHERE id = :'pid' AND status = 'open';   -- or SET status='liquidated', closed_at=now() if it should be closed
UPDATE trade.liquidation_rungs SET state = 'resolved', updated_at = now()
 WHERE rung_id = :'rung_id' AND position_id = :'pid' AND state = 'abandoned' RETURNING rung_id, state;
-- exactly one row from each, else ROLLBACK and re-read; otherwise COMMIT
COMMIT;
```

Check: next tick (15 s) shows `skipped_healthy` or a new rung, the parked line stops, section 5 is clean for it.
2.4 Old-style claims: a position parked by a `liquidation_attempts` row (`liquidation_id = 'liq:<pid>'`) is released by deleting that row after reconciling as above.

## 3. Margin drift, clipped, short (rung applied; books disagree by `amount`; `margin_drift` stores it)

- Closing, `amount` > 0: the trader added margin during the rung; stranded in the pot. Check the ledger balance equals `amount`, then post a `futuresMarginRelease` of `amount` through the operator door, key `futures.margin.release:<pid>:rung:<rung_id>:drift`. Safe only if pot and row agreed before the rung.
- Closing, `amount` < 0: funding took margin and posts its own legs; nothing to post; check the pot is 0.
- Partial, clipped: `margin_current` was floored at 0; if the ledger still holds margin, hand-set `margin_current` to it.
- Partial, `loss_short`: the pot held less; the trader was charged `amount` less than the mark implied (`plan.lossShort`). On the house; decide whether acceptable. Nothing to post.
- Closing, pot short for the loss: the rest went to insurance (`plan.fromInsurance`). Closing, `release_short` (`plan.releaseShort`; may overlap `margin_drift`): check the pot is 0. Nothing to post.

### 3.1 `trade.liquidation_margin_divergence` (`row=`, `pot=`; the pot is truth)

- `pot` != `row` (crash between ledger post and row update, or a funding write floored the row): set `margin_current = pot`; the position is not parked, no release step. Persistent divergence means a writer loses writes: find it. Rungs plan from the smaller of row and pot, so an unhealthy divergent position is still liquidated.
- With a ladder policy the pot is read per open position per tick (about 670 requests/s at 10,000 positions); ledger unreachable means `trade.liquidation_tick_error` and nothing is liquidated. Batch that read before publishing a `ladderPolicy` (ADR section "Must be done before publishing a `ladderPolicy`").

### 3.2 `trade.liquidation_insurance_grown`

The pot shrank after planning so the fund paid `amount` more. Funding is ordinary; anything else is a bug: check the position's `futures.margin.release:<pid>:...` and `dated-settle:<pid>` transactions between the rung's `created_at` and the loss's `posted_at` (on an expired dated contract settlement and a rung met: report it). Nothing to post.

## 4. Deploy gate (first deploy of rungs, and any deploy that changes how rungs plan)

Old claim-based rungs are invisible to the new code except closing claims in `trade.liquidation_attempts`; a partial rung that posted its loss under the old key (`futures.loss:liq:<pid>:loss:partial:<closed>:<size>`) and crashed before reducing the row has no marker and would be booked again. So:

1. Set `TRADE_FUTURES_JOBS_ENABLED=false` on svc-trade, roll out, confirm `futures.liquidation` stopped.
2. Deploy (migration `0050_liquidation_rungs`).
3. Run the section 5 reconciliation on a staging snapshot of production first: a healthy book has ordinary mismatches and step 4 would park each. Decide the hand-fix per mismatch class, then run it on production.
4. Park each mismatching open position (`INSERT INTO trade.liquidation_attempts (liquidation_id, position_id) VALUES ('liq:'||:'pid', :'pid'::uuid) ON CONFLICT (liquidation_id) DO NOTHING`), fix by hand as in section 2, release with 2.4.
5. Set `TRADE_FUTURES_JOBS_ENABLED=true`; watch the first ticks for section 1 lines.

## 5. Recurring reconciliation (daily, and before and after any deploy touching positions)

Two services' schemas: query each in its own database and compare (e.g. `\copy` to CSV, join). Clean = open position's `trade.positions.margin_current` equals its ledger collateral `balance` (missing row = 0), and a `closed`/`liquidated` position holds none.

Extract `id, user_id, margin_asset, status, margin_current` from `trade.positions`, and from the ledger `substring(purpose FROM 10)` (position id), `owner_id`, `asset_id`, `balance` where `kind='collateral' AND purpose LIKE 'position:%' AND owner_type='user'`.

Rung health (trade DB), normally zero rows: `abandoned` rungs with no newer rung; `applied` with `margin_drift <> 0`; `planned`/`posted` with `updated_at` older than 10 minutes, or closing `applied` with `announced_at IS NULL` older than 10 minutes.

### 5.1 Reconcile applied rungs to the ledger (daily, and after any section 3 incident)

The ledger wins over the rung's `plan`. `reconcileRungsToLedger` (`services/svc-trade/src/futures/liquidation-reconcile.ts`, pure) takes these extracts, or load scratch tables `rung_plan`, `ledger_loss`, `insurance_out` and diff. Amounts are 1e18 integers: compare as strings or `numeric`.

```sql
-- trade DB -> rung_plan
SELECT 'futures.loss:'||liquidation_id||':rung:'||rung_id::text||':loss' AS loss_key, position_id, kind,
       plan->>'marginTaken' AS margin_taken, plan->>'fromInsurance' AS from_insurance
  FROM trade.liquidation_rungs WHERE state = 'applied';
-- ledger DB -> ledger_loss
SELECT t.idempotency_key AS loss_key, t.meta->>'fromMargin' AS from_margin, t.meta->>'fromInsurance' AS from_insurance
  FROM ledger.ledger_tx t WHERE t.reason = 'futures.loss.realized' AND t.idempotency_key LIKE 'futures.loss:%:rung:%:loss';
-- ledger DB -> insurance_out ('credit' = value leaving)
SELECT t.idempotency_key AS loss_key, t.reason, (e.amount * 1000000000000000000)::numeric(38, 0) AS amount
  FROM ledger.ledger_entries e JOIN ledger.ledger_tx t ON t.id = e.tx_id JOIN ledger.accounts a ON a.id = e.account_id
 WHERE a.owner_type = 'house' AND a.owner_id = 'insurance-fund' AND a.kind = 'available'
   AND e.direction = 'credit' AND t.reason = 'futures.loss.realized';
```

Zero rows must come back where the plan books something (margin_taken + from_insurance > 0) with no ledger row, or where `from_margin`/`from_insurance` differ from the plan; the sum of `insurance_out.amount` joined on `loss_key` must equal the sum of plan `from_insurance`. Insurance credits under other keys (`futures.loss:close:...`, pre-rung liquidations, booked-not-applied) are informational (`ledgerOther`). Any difference: edit neither side; find the disagreeing writer, post any correction through the operator door.

## 6. A rung stuck live (`planned` or `posted`, erroring every tick)

While live the trader is refused withdrawals, closes, leverage changes (409 `trade.liquidation_in_progress`) and adding margin on a closing rung. Do not edit the position row around it.

- `trade.liquidation_insurance_underfunded_on_replay`: check the pot (section 2) against the plan's collateral leg. If the pot holds less, the code amends the loss itself (closing: missing part to the insurance leg; partial: `trade.liquidation_loss_short`); no top-up. Only if the pot holds enough and insurance is below `plan.fromInsurance`, top the fund up (or follow the ADL policy). Any other persistent refusal (frozen posting, unknown account, idempotency conflict, a margin release still refused): fix on the ledger side.
- Decide: list the rung's recipe keys (`jsonb_array_elements(plan->'recipes')`) and check which exist in `ledger.ledger_tx.idempotency_key`. Nothing booked: set it `abandoned` then `resolved`; the next tick plans afresh. Loss booked (usual): fix the ledger cause (unfreeze, restore account) and let the next tick apply it; abandon only if the position must be hand-closed or reduced.
- To abandon, in ONE transaction: `UPDATE trade.liquidation_rungs SET state='abandoned', updated_at=now() WHERE rung_id=:'rung_id' AND position_id=:'pid' AND state IN ('planned','posted') RETURNING rung_id` (exactly one row or ROLLBACK), then continue with section 2. The position is now parked (`trade.liquidation_abandoned_parked`); if several are, stop `TRADE_FUTURES_JOBS_ENABLED` first.
