# One-Line Empirical Replay (`tooling/replay-lines`)

Offline empirical replay ruler, planted-account proof suite, and zero-per-person-row shard aggregator for `project-state#5691` (shared plan `project-state#5690`).

Evaluates the 7 plan sentences, **THE GUARDIAN vs. Plain Stop**, **YOUR LAST YEAR** (both the non-overlapping 3-part avoidable split and the usual-loss-exit / 1-minute-return assumption audit), **all 100 ideas**, the **two beta-switch sentences** (`beta-two.mjs` + `beta-two-rollup.mjs`), the **same-moment paired BEST CUT vs. Add a Stop (3% app, 5%, 8%) comparison across 13 real-time regimes** (`cut-vs-stop.mjs` + `cut-vs-stop-rollup.mjs`), and the **final three-point settling audit** (`settle-three.mjs` + `settle-three-rollup.mjs`: exact S7 app stop vs coin-scaled & 8% stops, one-bad-day ruin counts + median hurt cost, and full account-level carry-forward `Next Clip` & `Stop Ratchet` with live open size and ex-top-3 outlier checks) — carrying equity and remaining position sizes forward event-by-event across real multi-resolution historical candles (`1m`, `5m`, `15m`, `1h`, `1d`) and exact Hyperliquid tiered maintenance margins.

## Floor & Safety Guarantees

1. **Pure Offline Ruler:** Zero network calls, zero exchange host imports, zero signing, zero orders, and zero edits to `packages/venue-practice` or `tooling/ci/boundary-scan.mjs`.
2. **Zero Per-Person Artifact Rows (`shard-rollup.mjs`):** Parallel shards fold each account in memory into strictly additive cohort totals and coarse frequency histograms (`shard_rollup_v1`), writing only aggregate shard sums plus at most a handful of 2-sig-fig rounded example sentences. Every output is verified by `assertAnonymizedForPublicRepo()`.
3. **Exact BigInt Money:** All prices, sizes, fees, funding, margin tiers, and liquidations use exact 18-decimal `BigInt` (`SCALE = 10n ** 18n`) arithmetic matching `@intafaced/ledger-client/money` and `@intafaced/venue-contracts`.
4. **Honest Unknowns:** Missing candles, 2,000-fill truncation (`fromMs`), unrecorded historical cross/isolated modes, unrecorded cancelled stops, and off-exchange bills/bank balances are tracked explicitly — never counted as a success.

## Verification (Ruler Proof on Hand-Worked Planted Accounts & Rollups)

```bash
node --test tooling/replay-lines/planted.test.mjs tooling/replay-lines/scorer.test.mjs tooling/replay-lines/beta-two.test.mjs tooling/replay-lines/cut-vs-stop.test.mjs tooling/replay-lines/settle-three.test.mjs
```

## Calibration & Verdict Rules

- Stratified deterministic split by `(initial equity size bucket × fate)` so liquidated and dormant/left accounts split evenly between **300 train** and **700+ unseen holdout**.
- Thresholds are settled strictly on the training split, locked, and judged on the unseen holdout.
- A sentence earns **`stays`** only if it speaks at most **once in 20 orders** (`<= 0.05` median per account), helps at least **twice as many accounts as it hurts** (`helped >= 2 × hurt`), has non-negative cautious net effect, and is observable from public data.
