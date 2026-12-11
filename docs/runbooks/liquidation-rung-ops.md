# Runbook: liquidation rungs (svc-trade futures)

Code: `services/svc-trade/src/futures/liquidation-rungs.ts`, table `trade.liquidation_rungs`. Money law: the ledger is the only book. Nothing below edits `ledger.*`; a ledger movement is always a posting through the operator door in [`INCIDENT-MONEY-PATH-RUNBOOK.md`](INCIDENT-MONEY-PATH-RUNBOOK.md). `trade.positions` is the mirror: hand-fix it to match the ledger, never the other way.

A rung is one tranche of a liquidation, stored before its first ledger post: `planned` -> `posted` -> `applied`. A rung whose loss is booked but whose position row cannot be reconciled is `abandoned`, and the position is parked until an operator marks the rung `resolved`.

Every alert here is an error-level log line (job `futures.liquidation`), not a page: no paging route exists, so someone must watch that log.

## 1. Flags (every tick while true)

| Log line                                                                                                                                                                           | Section |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `trade.liquidation_row_changed_after_post`, `liquidation parked: the latest rung was abandoned`, `liquidation rung parked: claim exists but position still open` (old-style claim) | 2, 2.4  |
| `trade.liquidation_margin_drift`, `trade.liquidation_margin_clipped`, `trade.liquidation_release_short`, `trade.liquidation_loss_short`                                            | 3       |
| `trade.liquidation_margin_divergence`                                                                                                                                              | 3.1     |
| `trade.liquidation_insurance_grown`                                                                                                                                                | 3.2     |
| `trade.liquidation_insurance_underfunded_on_replay`                                                                                                                                | 6       |
| `trade.liquidation_announce_failed`: a close committed but its bus announcement did not publish; retried once per tick. Fix the bus.                                               |         |

## 2. Release a parked position

A position is parked when its latest rung (by `created_at`) is `abandoned`. An unhealthy parked position is not being liquidated; the trader is refused close, margin withdrawal and leverage changes (409 `trade.position_under_review`) while adding margin still works; a parked position on an expired dated contract is neither liquidated nor settled. Work these first, per position.

### 2.1 Look

```sql
-- trade DB
SELECT rung_id, kind, state, from_size, from_margin, margin_drift, plan->>'sizeClosed' AS size_closed,
       plan->>'marginTaken' AS margin_taken, created_at
  FROM trade.liquidation_rungs WHERE position_id = :'pid' ORDER BY created_at;

SELECT id, user_id, status, size, margin_current, margin_asset
  FROM trade.positions WHERE id = :'pid';
```

```sql
-- ledger DB: the truth
SELECT balance FROM ledger.accounts
 WHERE kind = 'collateral' AND purpose = 'position:' || :'pid'
   AND owner_type = 'user' AND owner_id = :'user_id' AND asset_id = :'asset';
```

From the rung's ledger postings (`futures.loss:liq:<pid>:rung:<rung_id>:loss`; for a closing rung `futures.margin.release:<pid>:rung:<rung_id>`) work out what the position should look like: remaining size, and margin equal to the ledger collateral balance above.

### 2.2 Fix and release, in ONE transaction

```sql
BEGIN;
-- (a) make the mirror match the ledger
UPDATE trade.positions
   SET margin_current = :ledger_balance,          -- must equal the ledger.accounts balance read above
       size           = :correct_size,            -- omit if size is right
       updated_at     = now()
 WHERE id = :'pid' AND status = 'open';
-- ...or, if the position should be closed:
-- UPDATE trade.positions SET status = 'liquidated', closed_at = now(), updated_at = now() WHERE id = :'pid' AND status = 'open';

-- (b) release the park. Exactly one row must come back, the abandoned one.
UPDATE trade.liquidation_rungs
   SET state = 'resolved', updated_at = now()
 WHERE rung_id = :'rung_id' AND position_id = :'pid' AND state = 'abandoned'
RETURNING rung_id, state;
-- If (a) or (b) touched 0 rows: ROLLBACK and re-read; otherwise COMMIT.
COMMIT;
```

### 2.3 Check

The next tick (default 15 s) must show `skipped_healthy` or a new rung, and the `liquidation parked` line for this position must stop. Re-run the section 5 reconciliation for it: clean.

### 2.4 Old-style claims

A position parked by a `liquidation_attempts` row (`liquidation_id = 'liq:<pid>'`) is released by deleting that row once the position is reconciled as above:

```sql
DELETE FROM trade.liquidation_attempts WHERE liquidation_id = 'liq:' || :'pid';
```

## 3. Margin drift, clipped, short (the rung applied; the books disagree by `amount`)

`margin_drift` on the rung stores the same number.

- **Closing rung, `amount` > 0:** the trader added margin while the rung posted, so that margin is stranded in the position's collateral pot. Check the ledger balance (2.1) equals `amount`, then post a `futuresMarginRelease` of `amount` through the operator door, key `futures.margin.release:<pid>:rung:<rung_id>:drift`. The code does not do this itself: it is safe only if pot and row agreed before the rung, which is what is in doubt.
- **Closing rung, `amount` < 0:** funding took margin between post and apply and posts its own ledger legs; nothing to post. Check the closed position's pot is 0; if not, treat as stranded margin.
- **Partial rung, clipped:** the row held less margin than the loss took, so `margin_current` was floored at 0. If the ledger still holds margin for the position, hand-set `margin_current` to it (`UPDATE ... WHERE id = :'pid' AND status = 'open'`).
- **Partial rung, `loss_short`:** the pot held less than planned, so the loss was booked for less (`plan.lossShort`); the trader was charged `amount` less than the mark implied. This is on the house; decide whether acceptable. Nothing to post.
- **Closing rung, pot short for the loss:** the missing part moved to the insurance leg (`plan.fromInsurance`). Nothing to post.
- **Closing rung, `release_short`:** the release was posted for less than planned (`plan.releaseShort`; `margin_drift` stores the row-side difference, they overlap when funding hit both). Check the closed position's pot is 0. Nothing to post.

### 3.1 `trade.liquidation_margin_divergence` (row and ledger pot disagree)

The line gives `row=` and `pot=`. The ledger pot is the truth.

- `pot` below `row`: the row claims margin the ledger does not hold (a crash between a ledger post and the row update, or a funding write that floored the row while its ledger leg was refused). The tick planned from the pot. Set `margin_current = pot` (2.1, 2.2(a)); the position is not parked, so no release step.
- `pot` above `row`: the ledger holds margin the row forgot. The tick planned from the row, the smaller figure. Set the row to the pot.
- A position that keeps diverging has a mirror that keeps losing writes: find the writer. An unhealthy divergent position is still liquidated, from the smaller figure.
- Once a ladder policy is published the pot is read once per open position per tick; if the ledger is unreachable every position errors (`trade.liquidation_tick_error`) and nothing is liquidated. That read must be batched or limited to near-threshold positions before a `ladderPolicy` is published (about 670 requests per second at 10,000 positions); see the ADR section "Must be done before publishing a `ladderPolicy`".

### 3.2 `trade.liquidation_insurance_grown` (the fund paid more than planned)

The pot shrank after planning, so the fund paid `amount` more. Funding is the ordinary cause. A withdrawal or close should be impossible while a rung is live (409), so any other cause is a bug: look at the position's `futures.margin.release:<pid>:...` and `dated-settle:<pid>` ledger transactions between the rung's `created_at` and the loss's `posted_at`. On an expired dated contract it means settlement and a rung met; report it. Nothing to post.

## 4. Deploy gate (first deploy of rungs, and any deploy that changes how rungs plan)

Rungs in flight under the old claim-based code are invisible to the new code, except closing claims in `trade.liquidation_attempts`. A partial rung that posted its loss under the old key (`futures.loss:liq:<pid>:loss:partial:<closed>:<size>`) and crashed before reducing the row has no marker, and the new code would book that tranche again. So reconcile first:

1. Set `TRADE_FUTURES_JOBS_ENABLED=false` on svc-trade and roll out (stops liquidation, funding and settlement). Confirm `futures.liquidation` no longer runs.
2. Deploy (migration `0050_liquidation_rungs`).
3. Run the section 5 reconciliation once on a staging snapshot (a restore of production data) and read the mismatches first: ordinary mismatches exist in a healthy book (for example a funding write that floored the row's margin at 0 while its ledger leg was refused), and step 4 would park each of them, possibly the whole book. Decide the hand-fix per mismatch class, then run it for every open position in production.
4. Park each mismatching open position so the new code does not plan against a half-booked tranche, then fix it by hand as in section 2 and release it with 2.4:
   ```sql
   INSERT INTO trade.liquidation_attempts (liquidation_id, position_id)
   VALUES ('liq:' || :'pid', :'pid'::uuid) ON CONFLICT (liquidation_id) DO NOTHING;
   ```
5. Set `TRADE_FUTURES_JOBS_ENABLED=true` and watch the first ticks for any section 1 line.

## 5. Recurring reconciliation (daily, and before and after any deploy that touches positions)

The schemas belong to two services: run each query against its own database and compare (for example `\copy (...) TO 'trade.csv' CSV` for both, then join). A position is clean when its row margin equals its ledger collateral balance, and a position that is not open holds no collateral.

```sql
-- trade DB
SELECT id::text AS position_id, user_id::text, margin_asset AS asset, status, margin_current AS margin
  FROM trade.positions ORDER BY id;
```

```sql
-- ledger DB: one row per position pot
SELECT substring(purpose FROM 10) AS position_id, owner_id AS user_id, asset_id AS asset, balance
  FROM ledger.accounts
 WHERE kind = 'collateral' AND purpose LIKE 'position:%' AND owner_type = 'user'
 ORDER BY 1;
```

Flag: an open position where `margin <> balance` (a missing ledger row counts as 0); any `closed` or `liquidated` position with `balance > 0` (stranded margin).

Rung health (trade DB); all three must normally return zero rows:

```sql
-- abandoned and not yet resolved: parked positions
SELECT position_id, rung_id, created_at FROM trade.liquidation_rungs
 WHERE state = 'abandoned' AND NOT EXISTS (
   SELECT 1 FROM trade.liquidation_rungs n
    WHERE n.position_id = liquidation_rungs.position_id AND n.created_at > liquidation_rungs.created_at);

-- applied rungs whose margin did not reconcile
SELECT position_id, rung_id, kind, margin_drift FROM trade.liquidation_rungs
 WHERE state = 'applied' AND margin_drift <> 0;

-- live rungs stuck for more than 10 minutes, or closes never announced
SELECT position_id, rung_id, kind, state, created_at FROM trade.liquidation_rungs
 WHERE (state IN ('planned','posted') AND updated_at < now() - interval '10 minutes')
    OR (kind = 'closing' AND state = 'applied' AND announced_at IS NULL AND updated_at < now() - interval '10 minutes');
```

### 5.1 Reconcile applied rungs to the ledger (daily, and after any section 3 incident)

The rung's `plan` says what it meant to book; the ledger says what was booked; the ledger wins. `reconcileRungsToLedger` in `services/svc-trade/src/futures/liquidation-reconcile.ts` (pure, read-only) takes the extracts below, or compare them in a scratch database with the diff queries. Amounts are the ledger's integer scale (1e18) on both sides: compare as strings or `numeric`.

```sql
-- trade DB: what each applied rung planned to book
SELECT 'futures.loss:' || liquidation_id || ':rung:' || rung_id::text || ':loss' AS loss_key,
       position_id, kind,
       plan->>'marginTaken'   AS margin_taken,
       plan->>'fromInsurance' AS from_insurance
  FROM trade.liquidation_rungs
 WHERE state = 'applied';
```

```sql
-- ledger DB: the loss transactions the rungs booked
SELECT t.idempotency_key AS loss_key,
       t.meta->>'fromMargin'    AS from_margin,
       t.meta->>'fromInsurance' AS from_insurance
  FROM ledger.ledger_tx t
 WHERE t.reason = 'futures.loss.realized'
   AND t.idempotency_key LIKE 'futures.loss:%:rung:%:loss';

-- ledger DB: what left the insurance fund ('credit' = value leaving the account)
SELECT t.idempotency_key AS loss_key, t.reason, (e.amount * 1000000000000000000)::numeric(38, 0) AS amount
  FROM ledger.ledger_entries e
  JOIN ledger.ledger_tx t ON t.id = e.tx_id
  JOIN ledger.accounts a ON a.id = e.account_id
 WHERE a.owner_type = 'house' AND a.owner_id = 'insurance-fund' AND a.kind = 'available'
   AND e.direction = 'credit' AND t.reason = 'futures.loss.realized';
```

Load the three results into scratch tables `rung_plan`, `ledger_loss`, `insurance_out` and run:

```sql
-- per rung: must return ZERO rows. A plan that books nothing (an empty pot) has no ledger row and is fine.
SELECT p.loss_key, p.position_id, p.margin_taken, l.from_margin, p.from_insurance, l.from_insurance AS ledger_from_insurance
  FROM rung_plan p
  LEFT JOIN ledger_loss l USING (loss_key)
 WHERE (p.margin_taken::numeric + p.from_insurance::numeric) > 0 AND l.loss_key IS NULL
    OR (l.loss_key IS NOT NULL AND (l.from_margin::numeric <> p.margin_taken::numeric
                                 OR l.from_insurance::numeric <> p.from_insurance::numeric));

-- in total: must return equal figures
SELECT (SELECT coalesce(sum(i.amount), 0) FROM insurance_out i JOIN rung_plan p USING (loss_key)) AS ledger_rung_keyed,
       (SELECT coalesce(sum(from_insurance::numeric), 0) FROM rung_plan)                           AS plans;
```

Insurance credits under a key that is not an applied rung's loss key (voluntary-close shortfalls `futures.loss:close:...`, pre-rung liquidations, a rung booked but not yet applied) show as `ledgerOther` and are informational. Any per-rung row or a non-zero difference means ledger and rung table disagree: edit neither; read the rung (2.1), find which writer disagreed, and post any correction through the operator door.

## 6. A rung stuck live (`planned` or `posted`, erroring every tick)

While a rung is live the trader is refused withdrawals, closes and leverage changes (409 `trade.liquidation_in_progress`), and adding margin too if it is a closing rung. That is intended: do not work around it by editing the position row.

- `trade.liquidation_insurance_underfunded_on_replay`: check the position's pot first (2.1) against the loss recipe's collateral leg in the plan. If the pot holds less, the code amends the loss itself (the missing part moves to the insurance leg on a closing rung, `trade.liquidation_loss_short` on a partial rung); no top-up needed. Only if the pot holds enough and the insurance balance is below `plan.fromInsurance`, top the fund up (or follow the ADL policy); the next tick finishes it.
- A refused margin release is amended automatically when the pot holds less than planned. If still refused, the pot holds more than planned yet the post fails: a ledger-side problem, read the ledger error in the log.
- Any other persistent ledger refusal (frozen posting, unknown account, idempotency conflict): fix it on the ledger side.

To decide:

1. Which recipe keys are booked?
   ```sql
   -- trade DB: the keys the rung posts
   SELECT r->>'idempotencyKey' AS key, r->>'reason' AS reason
     FROM trade.liquidation_rungs, jsonb_array_elements(plan->'recipes') r WHERE rung_id = :'rung_id';
   ```
   ```sql
   -- ledger DB: which exist. :'keys' = '{futures.loss:liq:...:loss,futures.margin.release:...}'
   SELECT idempotency_key, posted_at FROM ledger.ledger_tx WHERE idempotency_key = ANY (:'keys'::text[]);
   ```
2. Nothing booked (no loss key): the rung cost nothing and can be given up: set it `abandoned`, then `resolve` it; the next tick plans afresh.
3. The loss is booked (the usual case): fix the cause on the ledger side (unfreeze posting, restore the account) and let the next tick apply it. Abandon only if the position must be hand-closed or hand-reduced.
4. To abandon, in ONE transaction, then continue with section 2 (hand-fix the row to the ledger, then resolve):
   ```sql
   BEGIN;
   UPDATE trade.liquidation_rungs
      SET state = 'abandoned', updated_at = now()
    WHERE rung_id = :'rung_id' AND position_id = :'pid' AND state IN ('planned','posted')
   RETURNING rung_id, state;       -- exactly one row, or ROLLBACK
   COMMIT;
   ```
   The position is now parked (`trade.liquidation_abandoned_parked`). If several positions are in this state, stop `TRADE_FUTURES_JOBS_ENABLED` first.
