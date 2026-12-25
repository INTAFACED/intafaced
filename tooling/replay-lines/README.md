# One-Line Empirical Replay (`tooling/replay-lines`)

Empirical replay ruler and GitHub-runner harness for `project-state#5691` (shared plan `project-state#5690`).

Measures the 7 plan sentences, **THE GUARDIAN vs. Plain Stop**, **YOUR LAST YEAR**, and **all 100 ideas** on up to 1,000+ real, public, hand-traded Hyperliquid accounts — carrying equity and remaining position sizes forward event-by-event across real multi-resolution historical candles (`1m`, `5m`, `15m`, `1h`, `1d`) and exact Hyperliquid tiered maintenance margins.

## Floor & Safety Guarantees

1. **GitHub Runners Only:** `fetch-candles.mjs` and `fetch-shard.mjs` refuse to execute unless `GITHUB_ACTIONS=true`. Neither the founder's Mac nor the Linux box ever calls Hyperliquid from this tooling.
2. **Read-Only Doors Only:** All exchange reads go through `createPublicReplayReader` in `@intafaced/venue-practice` (wrapping the existing rate-limited `AddressReader` + `MarketReader`). Zero signing, zero orders, clean under `tooling/ci/boundary-scan.mjs`.
3. **Public-Repo Privacy:** Wallet addresses, counterparty addresses, order IDs, fill IDs, raw trade traces, and transaction hashes never leave runner memory. Every output artifact is verified by `assertAnonymizedForPublicRepo()` before writing.
4. **Exact BigInt Money:** All prices, sizes, fees, funding, margin tiers, and liquidations use exact 18-decimal `BigInt` (`SCALE = 10n ** 18n`) arithmetic matching `@intafaced/ledger-client/money` and `@intafaced/venue-contracts`.
5. **Honest Unknowns:** Missing candles, 2,000-fill truncation (`fromMs`), unrecorded historical cross/isolated modes, unrecorded cancelled stops, and off-exchange bills/bank balances are tracked explicitly — never counted as a success.

## Verification (Ruler Proof on 10 Hand-Worked Planted Accounts)

```bash
node --test tooling/replay-lines/planted.test.mjs tooling/replay-lines/scorer.test.mjs
```

## Calibration & Verdict Rules

- Stratified deterministic split by `(initial equity size bucket × fate)` so liquidated and dormant/left accounts split evenly between **300 train** and **700+ unseen holdout**.
- Thresholds are settled strictly on the training split, locked, and judged on the unseen holdout.
- A sentence earns **`stays`** only if it speaks at most **once in 20 orders** (`<= 0.05` median per account), helps at least **twice as many accounts as it hurts** (`helped >= 2 × hurt`), has non-negative cautious net effect, and is observable from public data.
