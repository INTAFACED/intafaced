# svc-quant: sandboxed strategy runtime (§29)

Runs user TypeScript/JavaScript and Python against an internal paper book. It is not a second money book: fills never post to the ledger. User code never sees Node, `fetch` or raw sockets. If the isolate cannot boot, the procedure refuses `quant.sandbox_unwired` rather than inventing PnL.

## API

Internal tRPC; read the guards and zod schemas in the routers. Rules that the code does not make obvious:

- The account is never taken from the body when a session is present: it is `principal.sub_account` or `principal.userId`. A service with no principal must be in `STUDIO_SERVICE_ALLOWLIST` (empty today) and send `accountId`.
- Another account's strategy or run reads as `NOT_FOUND` / `quant.studio_not_found` (or `quant.run_not_found`), the same as a missing id.
- Writes need `idempotencyKey`; a replay returns the first result. `studio.save` also needs `clientStrategyId`. `studio.list` and `listDeleted` refuse an omitted `limit` (1 to 50).
- A strategy trades by order `blocks` or by signal `modules`, never both. The stored source is generated from the rules; nothing evaluates it.
- `marketplace.claim` reads pnl from the stored run; a client `pnl` is rejected. The run must be the caller's, finished and simulated. No listing is created.
- `backtest.run` absent cost model is `costs: null`, not zero; result body capped at 262144 bytes.
- `live.deploy` refuses `quant.live_disabled` while the platform switch `live.enabled` is blank, and writes nothing. No funding move exists in this build.
- Storage is Postgres when `DATABASE_URL` and `DATABASE_POOL_MAX` are both set (no defaults; else `quant.database_url_unset` / `quant.database_pool_max_unset`). Apply `drizzle/0000_quant_strategies.sql` with `pnpm db:migrate` before serving. The in-memory repository is for tests.
- `GET /ready`: the isolate is not reported `wired` while the lake is `missingLake()` (`quant.backtest_lake_missing`).

## Events

Publishes one subject, `intafaced.quant.order.filled` (stream `INTAFACED_QUANT`). Every 15 seconds `src/notify/sweep.ts` publishes each fill made at or after the alert was created, keyed `quant.fill:<alertId>:<runId>:<n>`, then marks it announced. A crash between publish and mark republishes the same id; svc-notify writes one notice per id. Payloads carry `mode: paper`, ids, decimal strings and the rendered message, never source, keys or a balance. Consumes nothing.

## Ledger

Holds no balances and posts no ledger transactions. Starting cash is a caller-supplied decimal string, marks are fixture prices, PnL comes from the run's fills.

## Owner-set values

Blank means refuse; none is filled in by default.

- `QUANT_PAPER_FEE_BPS` (blank refuses `quant.paper_fee_unset`); the fee is an owner value.
- `QUANT_RELEASE_NOTE_MAX` (1 to 2000); `QUANT_SHARE_RATE`, `QUANT_SHARE_WINDOW_SEC`; `QUANT_EMBED_ORIGINS` (blank refuses only `result.share.embed`); `QUANT_EDIT_LOCK_SECONDS`.
- Gate and out-of-sample criteria (`gate.paperMinutes`, `gate.maxDrawdownPercent`, `library.queuePageSize`): the operator's stored value (`ops.criteria.set`) wins over the boot value (`QUANT_OOS_*`).
- Quotas: every limit and `QUANT_DEFAULT_QUOTA_PROFILE` are owner values. A blank limit refuses `quant.quota_unset`; `0` refuses every create. A profile is a name, not a price: tiers, pricing and billing are not here. `QUANT_TEST_QUOTA_SEED` is for local and CI only.
- Library: `QUANT_LIBRARY_LICENCES` and `QUANT_REALISM_CHECKLIST`. Free listings only: no price, subscription or profit share, and never ordered by return.
- Monte Carlo: `QUANT_MONTECARLO_RUNS`, `QUANT_MONTECARLO_MIN_TRADES`. Data lake: `QUANT_LAKE_SYMBOLS`, `QUANT_LAKE_CAPTURE_SECONDS`, `QUANT_LAKE_RETENTION_DAYS`; a gap is shown, never filled, and no account's own orders or fills are captured.
- The risk disclosure wording is owner and lawyer content; this service never writes any. `ops.disclosure.publish` is the audit row. An acceptance is per strategy version and disclosure version; rows are append-only.
- Venue Vault is trade-only when `QUANT_VENUE_VAULT` is set; unset refuses `quant.venue_vault_unset` on venue OMS calls.

## Traps

- A share token is a secret, hashed at rest, returned only by the call that inserts the link. A lost reply is repaired by revoke then create with the next `seq`. Revoked and unknown tokens both answer `quant.share_not_found` and are not counted against the rate.
- Quota counts lock the account's counters and write in one transaction; a replay is never counted again.
- Live approval: with policy `required: true`, a version goes live only with an approval by a shared teammate bound to a sha256 of the version's rules and risk settings; a change voids it. svc-trade's live start reads `liveApproval` on `studio.get` and refuses `quant.approval_required` (409).
- Live control for a teammate stops the owner's paper runs only; a live venue run (svc-trade) takes control from its owner alone.
- Promotion gate reads only this account's stored runs of that exact version and the stored criteria, never a request field. Nothing here goes live.
- A library listing is stale once its strategy has a newer version or is deleted; a protected listing's `source` is null to anyone but its owner.

## Kill-switch

`module.quant` at the edge (`/api/quant`). Flag `quant.sandbox` is rollout plan only; the live halt is the edge kill.
