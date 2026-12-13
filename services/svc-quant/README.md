# svc-quant: sandboxed strategy runtime (§29)

Runs user code against an internal paper book; fills never post to the ledger. If the isolate cannot boot, refuse `quant.sandbox_unwired`, never invent PnL.

## API

- The account is `principal.sub_account` or `principal.userId`, never the body; a service with no principal must be in `STUDIO_SERVICE_ALLOWLIST` (empty) and send `accountId`. Another account's strategy or run reads as not found.
- A strategy trades by order `blocks` or by signal `modules`, never both; nothing evaluates the stored source.
- `marketplace.claim` reads pnl from the stored run; a client `pnl` is rejected. Absent cost model is `costs: null`, not zero.
- `live.deploy` refuses `quant.live_disabled` while `live.enabled` is blank. No funding move exists.
- Postgres needs `DATABASE_URL` and `DATABASE_POOL_MAX` (no defaults); `/ready` is not `wired` while the lake is `missingLake()`.

## Events

Publishes only `intafaced.quant.order.filled`; the sweep republishes after a crash with the same id (svc-notify dedupes). Payloads never carry source, keys or a balance. Consumes nothing.

## Ledger

None: no balances, no ledger transactions.

## Owner-set values

Blank means refuse; none has a default: `QUANT_PAPER_FEE_BPS`, `QUANT_RELEASE_NOTE_MAX`, `QUANT_SHARE_RATE`, `QUANT_SHARE_WINDOW_SEC`, `QUANT_EMBED_ORIGINS`, `QUANT_EDIT_LOCK_SECONDS`, quota limits and `QUANT_DEFAULT_QUOTA_PROFILE` (a name, not a price), `QUANT_LIBRARY_LICENCES`, `QUANT_REALISM_CHECKLIST`, `QUANT_MONTECARLO_*`, `QUANT_LAKE_*`. Operator-stored criteria (`ops.criteria.set`) win over `QUANT_OOS_*`. Library: free listings only, never ordered by return. Risk disclosure wording is owner and lawyer content; this service writes none. `QUANT_TEST_QUOTA_SEED` is for the local and CI stack only. `QUANT_VENUE_VAULT` unset refuses venue OMS calls.

## Traps

- A share token is hashed at rest and returned only on insert; revoked and unknown both answer `quant.share_not_found`. A lost token is replaced by revoking, then creating with the next `seq`; a key repeat returns the link without the token.
- Live approval with `required: true` binds a sha256 of the version's rules and risk settings; a change voids it. Live control for a teammate stops the owner's paper runs only.
- An open backtest or sandbox run is held by a session lock of the process executing it (`src/runs/holds.ts`); one nobody holds is ended as `interrupted`, which frees its idempotency key. A paper run stays open until stopped.
- A protected library listing's `source` is null to anyone but its owner.

## Kill-switch

`module.quant` at the edge; flag `quant.sandbox` is rollout only.
