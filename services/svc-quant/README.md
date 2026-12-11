# svc-quant — sandboxed strategy runtime (§29)

Runs user TypeScript/JavaScript and Python against an internal paper book. It
is **not** a second money book: fills never post to the ledger.

User code never sees Node, `fetch`, or raw sockets. Market data and orders go
through the runtime API only. If the isolate cannot boot, the procedure refuses
`quant.sandbox_unwired` rather than inventing PnL.

## API

| Procedure                                     | Access                                                    | Input                                                                                                     | Output                                                                                                                                                                                                                                                                                           |
| --------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `health`                                      | public                                                    | —                                                                                                         | `{ ok, service }` — liveness, not a custody claim                                                                                                                                                                                                                                                |
| `studio.save`                                 | session or allow-listed service                           | `{ name, blocks or modules, risk, cash, clientStrategyId, idempotencyKey, releaseNote? }`                 | head plus version history                                                                                                                                                                                                                                                                        |
| `studio.list`                                 | session or allow-listed service                           | `{ limit, cursor? }` — omit limit is refused                                                              | that account's live heads, `nextCursor`                                                                                                                                                                                                                                                          |
| `studio.get`                                  | session or allow-listed service                           | `{ id }`                                                                                                  | head plus every version, or not found                                                                                                                                                                                                                                                            |
| `studio.update`                               | session or allow-listed service                           | `{ id, name, blocks or modules, risk, cash, idempotencyKey, releaseNote? }`                               | new version; older versions stay                                                                                                                                                                                                                                                                 |
| `studio.compile`                              | session or allow-listed service                           | `{ modules }`                                                                                             | generated source and declared inputs; a blank input refuses by name                                                                                                                                                                                                                              |
| `template.list`                               | session or allow-listed service                           | `{ limit, cursor? }`                                                                                      | newest version of each starter template; a blank limit refuses `quant.template_list_limit_unset`                                                                                                                                                                                                 |
| `template.get`                                | session or allow-listed service                           | `{ id }`                                                                                                  | every version, newest first; unknown is `quant.template_not_found`                                                                                                                                                                                                                               |
| `ops.template.publish`                        | `admin:write` (module quant)                              | `{ id, name, description, rules, releaseNote, reason, idempotencyKey }`                                   | next version; a set number refuses `quant.template_number_set`                                                                                                                                                                                                                                   |
| `studio.delete`                               | session or allow-listed service                           | `{ id, idempotencyKey }`                                                                                  | soft delete (`deletedAt`); versions kept                                                                                                                                                                                                                                                         |
| `studio.organise`                             | session or allow-listed service                           | `{ id, name, folder, description, idempotencyKey }`                                                       | sets the head (folder one level, blank is the root); adds no version (AL-editor-01)                                                                                                                                                                                                              |
| `studio.restore`                              | session or allow-listed service                           | `{ id, idempotencyKey }`                                                                                  | brings a deleted strategy back with its versions; not deleted returns the head                                                                                                                                                                                                                   |
| `studio.listDeleted`                          | session or allow-listed service                           | `{ limit, cursor? }` — omit limit is refused                                                              | the recycle bin: that account's deleted heads, `nextCursor`                                                                                                                                                                                                                                      |
| `studio.diff`                                 | session or allow-listed service                           | `{ id, from, to }`                                                                                        | line diff of source, blocks and rules between two versions; `quant.version_not_found`                                                                                                                                                                                                            |
| `studio.clone`                                | session or allow-listed service                           | `{ strategyId, clientStrategyId, idempotencyKey }`                                                        | version 1, name suffixed ` copy`                                                                                                                                                                                                                                                                 |
| `studio.run`                                  | session or allow-listed service                           | `{ id, idempotencyKey }`                                                                                  | sandbox result of that account's source; one run row                                                                                                                                                                                                                                             |
| `studio.operatorList`                         | admin scope                                               | `{ limit }`                                                                                               | metadata only (no source, no blocks)                                                                                                                                                                                                                                                             |
| `quickStart`                                  | session or allow-listed service                           | —                                                                                                         | `{ strategy, backtest, paperRun }` from the account's own rows                                                                                                                                                                                                                                   |
| `backtest.run`                                | session or allow-listed service                           | strategy id, `idempotencyKey`, windows, cost model                                                        | fill metrics plus `strategyVersion`; one run row                                                                                                                                                                                                                                                 |
| `backtest.get`                                | session or allow-listed service                           | `{ runId }`                                                                                               | owner equity curve, trades, costs; other accounts are not found                                                                                                                                                                                                                                  |
| `sandbox.capabilities`                        | `publicJurisdictionProcedure('quant','fiat')`             | —                                                                                                         | sandbox isolate + Venue Vault (not the lake)                                                                                                                                                                                                                                                     |
| `sandbox.run`                                 | `publicJurisdictionProcedure('quant','fiat')`             | `{ language, source, cash, idempotencyKey }`                                                              | fills, cash, pnl (strings); one run row                                                                                                                                                                                                                                                          |
| `marketplace.claim`                           | session                                                   | `{ runId, idempotencyKey }` — a client `pnl` is rejected                                                  | stored simulated pnl and stamp; no listing                                                                                                                                                                                                                                                       |
| `ops.runs`                                    | `admin:read`                                              | `{ limit, from?, to?, kind?, userId?, cursor? }`                                                          | kind, user, started, duration, outcome; no result                                                                                                                                                                                                                                                |
| `disclosure.current`                          | session or allow-listed service                           | —                                                                                                         | the published risk disclosure (`published: false` when none)                                                                                                                                                                                                                                     |
| `disclosure.status`                           | session or allow-listed service                           | `{ strategyId, strategyVersion }`                                                                         | disclosure, and whether this account accepted it for that version                                                                                                                                                                                                                                |
| `disclosure.accept`                           | session or allow-listed service                           | `{ strategyId, strategyVersion, disclosureVersion }`                                                      | one stored acceptance under `quant.disclose:<id>:v<n>:<d>`                                                                                                                                                                                                                                       |
| `ops.disclosure.publish`                      | `admin:write`                                             | `{ text, reason, idempotencyKey }`                                                                        | the next version; the wording is owner content                                                                                                                                                                                                                                                   |
| `ops.disclosure.counts`                       | `admin:read`                                              | —                                                                                                         | versions and acceptance counts, no accounts or wording                                                                                                                                                                                                                                           |
| `lifecycle.get`                               | session or allow-listed service                           | `{ strategyId, strategyVersion }`                                                                         | stage, stage rows, gate decisions and every gate check as it reads now; writes nothing                                                                                                                                                                                                           |
| `lifecycle.promote`                           | session or allow-listed service                           | `{ strategyId, strategyVersion, seq }`                                                                    | paper to candidate: one decision row and, approved, one stage row; blank criterion refuses                                                                                                                                                                                                       |
| `live.check`                                  | session or allow-listed service                           | `{ strategyId, strategyVersion }`                                                                         | the deploy wizard's compile check: each order the version would place live and whether the runner can (a stop loss or take profit refuses `trade.order_type_unsupported`, signal rules `quant.live_plan_unsupported`), and the platform live switch `live.enabled` (blank is off)                |
| `live.deploy`                                 | session or allow-listed service                           | `{ strategyId, strategyVersion, amount }`                                                                 | live off refuses `quant.live_disabled` and writes nothing; with live on, an unsupported order refuses by its check code and a compiling version `quant.live_deploy_unavailable` (no funding move in this build)                                                                                  |
| `ops.criteria.get`                            | `admin:read`                                              | —                                                                                                         | each owner criterion (gate and out-of-sample) with its value and whether operator or boot set it                                                                                                                                                                                                 |
| `ops.criteria.set`                            | `admin:write`                                             | `{ name, value, toBoot?, reason, idempotencyKey }`                                                        | one criterion; blank is not set; `toBoot` puts the boot value back; audit row with actor, reason                                                                                                                                                                                                 |
| `ops.library.queue`                           | `admin:read`                                              | `{ cursor? }`                                                                                             | every listing oldest first with its stored facts, state, audit rows and disputes, never its source; page size is the owner criterion `library.queuePageSize`, blank refuses `quant.library_queue_limit_unset` (J-algo-dev-10)                                                                    |
| `ops.library.hide` / `unhide` / `remove`      | `admin:write`                                             | `{ listingId, reason, seq }`                                                                              | one insert-only audit row under `(listing, seq)` with actor and reason; blank reason refuses `quant.moderation_reason_required`; a state the action does not take refuses `quant.moderation_state_invalid`; hidden or removed leaves the library, the record stays                               |
| `ops.library.dispute.open` / `resolve`        | `admin:write`                                             | `{ listingId, reason, ticketRef, seq }` / `{ disputeId, reason }`                                         | a dispute with its support ticket reference; resolved once with actor and reason                                                                                                                                                                                                                 |
| `ops.runCounts`                               | `admin:read`                                              | `{ from, to }`                                                                                            | counts by kind and outcome, `asOf`                                                                                                                                                                                                                                                               |
| `backtest.report`                             | session                                                   | `{ runId }`                                                                                               | print document: parameters, statistics, charts, coverage, warnings, labels                                                                                                                                                                                                                       |
| `result.share.get`                            | session                                                   | `{ runId }`                                                                                               | link count and whether one is active; no token                                                                                                                                                                                                                                                   |
| `result.share.create`                         | session                                                   | `{ runId, seq }`                                                                                          | one active link; the token is returned only by the call that stores it                                                                                                                                                                                                                           |
| `result.share.revoke`                         | session                                                   | `{ runId }`                                                                                               | the active link stops opening; the key is kept                                                                                                                                                                                                                                                   |
| `result.share.embed`                          | session                                                   | `{ runId, token }`                                                                                        | iframe snippet, or `quant.embed_origins_unset` when the origin list is blank                                                                                                                                                                                                                     |
| `result.share.public`                         | `publicJurisdictionProcedure('quant','fiat')`, no session | `{ token }`                                                                                               | the result with its simulation label; revoked and unknown are both not found                                                                                                                                                                                                                     |
| `notify.get`                                  | session or allow-listed service                           | `{ strategyId }`                                                                                          | the strategy's notification channels; in-app only until saved                                                                                                                                                                                                                                    |
| `notify.set`                                  | session or allow-listed service                           | `{ strategyId, channels }`                                                                                | in-app always; email, SMS, push kept (svc-notify refuses `vendor.*` with no sender); webhook or chat refuses `quant.notify_channel_unavailable` and saves nothing                                                                                                                                |
| `alert.list`                                  | session or allow-listed service                           | `{ strategyId }`                                                                                          | the strategy's fill alerts, oldest first                                                                                                                                                                                                                                                         |
| `alert.create`                                | session or allow-listed service                           | `{ strategyId, strategyVersion, template, ordinal }`                                                      | one alert under `quant.alert:<strategyId>:<account>:<ordinal>`; an unknown field refuses `alert.template_invalid`                                                                                                                                                                                |
| `team.get` / `team.set` / `team.remove`       | session (owner)                                           | `{ strategyId }`; `{ strategyId, memberId, role: view or edit, liveControl }`; `{ strategyId, memberId }` | collaborators, edit lock, support grants and every support read; a new collaborator counts on the plan (`collaborators`)                                                                                                                                                                         |
| `team.grant`                                  | session (owner)                                           | `{ strategyId, seconds, seq }`                                                                            | one time-boxed support grant under `quant.grant:<id>:<seq>`; 30 s to 7 days, else `quant.grant_invalid`                                                                                                                                                                                          |
| `team.shared` / `team.open`                   | session (teammate)                                        | — ; `{ strategyId }`                                                                                      | the strategies shared with the caller and the caller's account id; one with its newest source; not shared is not found                                                                                                                                                                           |
| `team.save`                                   | session (edit teammate)                                   | `{ strategyId, baseVersion, name, releaseNote? }`                                                         | a new version of the owner's strategy under `quant.team.save:<id>:<member>:v<n>`; view only `quant.permission_denied`; another's lock `quant.edit_locked`                                                                                                                                        |
| `team.lock` / `team.unlock`                   | session (owner or edit teammate)                          | `{ strategyId }`                                                                                          | the edit lock for `QUANT_EDIT_LOCK_SECONDS` (blank refuses `quant.edit_lock_unset`); the owner's `studio.update` waits while a teammate holds it                                                                                                                                                 |
| `team.paperRuns` / `team.stop`                | session (teammate)                                        | `{ strategyId }`; `{ strategyId, runId }`                                                                 | the owner's paper runs; a stop only with live control, else `quant.permission_denied`                                                                                                                                                                                                            |
| `team.order`                                  | session (teammate)                                        | `{ strategyId, runId, side, size }`                                                                       | a manual order to the owner's paper run: without live control `quant.permission_denied`; with it `quant.paper_manual_order_unsupported` (a paper run trades only by its rules); nothing is sent                                                                                                  |
| `ops.strategy.source`                         | `admin:read`                                              | `{ strategyId, ownerId }`                                                                                 | source only under an active grant, else name and versions; every read writes one insert-only audit row                                                                                                                                                                                           |
| `approval.policy.get` / `approval.policy.set` | session                                                   | — ; `{ required, idempotencyKey }`                                                                        | the account's live approval policy; blank (never set) asks nothing of a live start; one row per key under `quant.approval_policy:<account>:<key>`                                                                                                                                                |
| `approval.get`                                | session (owner or teammate)                               | `{ strategyId }`                                                                                          | the policy, the newest version, whether it may go live (`live.allowed`, `live.code`) and every review request with whether it still counts                                                                                                                                                       |
| `approval.request`                            | session (owner)                                           | `{ strategyId, strategyVersion }`                                                                         | one pending request bound to the version's rules and risk settings (`quant.approval:<id>:v<n>:<hash8>:request`); a blank policy refuses `quant.approval_policy_unset`                                                                                                                            |
| `approval.decide`                             | session (teammate)                                        | `{ strategyId, approvalId, decision, reason? }`                                                           | approves or rejects once; the requester refuses `quant.approval_self_review`, a non-teammate `quant.approval_not_found`, a changed version or risk `quant.approval_hash_stale`, a second decision `quant.approval_decided`                                                                       |
| `backtest.monteCarlo`                         | session                                                   | `{ runId, seed }`                                                                                         | percentiles of max drawdown and final equity, ruin probability against the strategy's equity-stop floor; a read, stored nowhere; blank `QUANT_MONTECARLO_RUNS` / `QUANT_MONTECARLO_MIN_TRADES` refuse by name, too few round trips `quant.montecarlo_trades_insufficient`                        |
| `backtest.search`                             | session or allow-listed service                           | `backtest.start`'s inputs and `grid: { fast, slow }`                                                      | every fast and slow pair with fast under slow (at most 25), each run in full and stored with `search`; every variant counts all of the search's trials, so its deflated Sharpe is deflated for them (J-algo-dev-02 #8); a grid with no pair, a repeat or too many refuses `quant.search_invalid` |
| `backtest.chance`                             | session                                                   | `{ runIds }` (2 to 25)                                                                                    | each run's p-value (the largest of its three chance tests), Holm-corrected for how many are checked, and whether it is distinguishable from chance at the owner's `QUANT_OOS_MAX_P_VALUE`; blank refuses `quant.chance_p_value_unset`; stored nowhere                                            |
| `lake.catalogue`                              | session                                                   | —                                                                                                         | per symbol and kind (tick, book, fill): rows, first, last, covered ranges, gaps, newest rows, capture interval and retention; blank settings refuse `quant.lake_store_unset` / `quant.lake_retention_unset`                                                                                      |
| `ops.lake.capture`                            | `admin:write`                                             | `{ symbol, capturing, reason, idempotencyKey }`                                                           | pauses or resumes one symbol's capture, insert-only under `quant.lake_capture:<symbol>:<key>`; an unlisted symbol refuses `quant.lake_symbol_unknown`                                                                                                                                            |

## Chance tests (J-algo-dev-02 #8, #9)

Every bar backtest is tested against chance (`src/engine/chance.ts`, `checks.ts`), and its verdict cannot pass if it
fails any test. Three checks carry a p-value, each judged against the owner's `QUANT_OOS_MAX_P_VALUE` (operator
criterion `oos.maxPValue`; blank makes every verdict inconclusive, naming it):

- `deflated_sharpe`: the per-bar Sharpe against zero, beside the Sharpe the best of the run's trials (its variant count)
  would show with no skill (Bailey and López de Prado, 2014), derived on every read from the stored equity.
- `random_control`: 39 random-signal controls on the same bars and costs, acting as often as the strategy did, from a seed
  of the run key without the strategy id; stored with the run.
- `late_and_costly`: the strategy again one bar later and at twice the fee rate and slippage, against the same controls.

`inside_bar_fills` warns when an exit filled at a stop or target inside a bar, and shows the run again with each such fill
at the next bar's open (`nextOpenRun`). A run stored before these existed reads its chance checks as not run and cannot
pass. A search variant (`search` set) is never the version's backtest for the promotion gate or a library listing.

## Python, Monte Carlo, the data lake and live approval (J-algo-dev-16)

- **Python** runs in the same sandbox as JavaScript and reports the same order events and the limits it ran under
  (`limits` on a run: wall clock, memory, output, operations, source length). `src/sandbox/python-parity.test.ts` runs one
  strategy in both and compares them. The client package is `sdks/python/intafaced_quant`.
- **Monte Carlo** (`src/backtest/montecarlo.ts`) nets a finished bar backtest's trades into round trips (fees included),
  draws them again with replacement under the caller's seed (`QUANT_MONTECARLO_RUNS` paths, at least
  `QUANT_MONTECARLO_MIN_TRADES` round trips), and reports nearest-rank p5 to p95. The same seed gives the same figures.
- **The data lake** (`src/lake/lake.ts`) captures svc-trade's public ticker, order book (10 levels) and trades for
  `QUANT_LAKE_SYMBOLS` every `QUANT_LAKE_CAPTURE_SECONDS` into `quant.lake_rows`, one `quant.lake_passes` row per symbol and
  pass, and drops rows older than `QUANT_LAKE_RETENTION_DAYS`. A failed read is a pass with no rows. A gap is more than
  twice the interval with no pass that captured; it is shown, never filled. Never an account's own orders or fills.
- **Live approval** (`src/approval/repository.ts`): with the account's policy `required: true`, a version goes live only
  with an approval by a teammate the strategy is shared with, bound to a sha256 of the version's rules and the
  strategy's risk settings. A new version or a risk change voids it. svc-trade's live start reads `liveApproval` on
  `studio.get` and refuses `quant.approval_required` (409), storing nothing.

## Strategy teams (J-algo-dev-08, AL-team-01)

An owner shares a strategy by the teammate's account id (shown to them under Shared with me). A teammate's save is a
new version of the owner's strategy, counted on the owner's plan. One edit lock per strategy (`quant.strategy_edit_locks`)
lapses at its stored time; taking it is one statement, so two people taking it at once get one lock. Support grants and
support reads are insert-only (`quant.support_grants`, `quant.support_reads`). Removing a teammate drops their access and
their lock; a run already going is left as it is. Live control here stops the owner's paper runs only: a live venue run
(svc-trade) takes control from its owner alone.

## Strategy library (J-algo-dev-09, AL-library-01, AL-library-02)

Free listings only: no price, no subscription, no profit share, and the library is never ordered by return. No money moves.

- `library.options`: the owner's licence list (`QUANT_LIBRARY_LICENCES`, `|`-separated) and realism checklist (`QUANT_REALISM_CHECKLIST`, JSON `{ version, items }`); null when blank.
- `library.check({ strategyId, strategyVersion, title, description, tags, visibility, licence })` writes nothing and returns five checks: `version` (the newest), `backtest` (a finished bar backtest of exactly this version), `costs` (that run's fees, slippage and delay), `claim` (no sentence of the title or description claims a return or safety from loss; a failure quotes the sentence) and `licence` (from the list). A blank licence list refuses `quant.library_licences_unset`. It never returns source.
- `library.publish` adds `checklistVersion` and `checklistAccepted`. An older version refuses `quant.listing_stale` (409); a failing check refuses `quant.listing_check_failed — <check> — <detail>` (412); then a checklist not accepted at its current version refuses `quant.realism_checklist_unaccepted`, and a blank one `quant.realism_checklist_unset`. Key `quant.listing:<strategy>:v<version>`: the same publish twice is one listing.
- A listing is stale once its strategy has a newer version or is deleted: `library.mine` shows it, `library.browse` leaves it out, and only a new check of the new version lists that version, as a new listing.
- `library.browse({ tag?, limit, cursor? })`: open and protected listings, oldest first (`seq`), no return figure. `library.preview` gives the title and the caller's access to anyone signed in. `library.get` is the page: for an invite-only listing without a grant it refuses `quant.listing_access_denied` (403); a protected listing's `source` is always null to anyone but its owner.
- `library.request`, `library.grant`, `library.revoke`: insert-only rows keyed `(listing, person, action, seq)`, `seq` being the rows the screen read; grant and revoke are the owner's only.
- `library.clone({ listingId })` copies the listed version into the caller's library as a new strategy at version 1 (key `quant.library.clone:<listing>`), with its lineage (`library.lineage`). A protected listing refuses `quant.listing_source_protected` (403).
- `library.review({ listingId, text })`: one per person per listing, only once the caller's own clone has a finished run (`quant.review_needs_run`, 412), and screened by the same claim check.
- Tables: `quant.library_listings`, `quant.library_access`, `quant.library_clones`, `quant.library_reviews` (`drizzle/20261115140000_quant_library.sql`); listings and access rows refuse update and delete.

## Fill alerts and strategy events (AL-live-06, AL-alerts-01)

svc-quant publishes one subject, `intafaced.quant.order.filled` (stream `INTAFACED_QUANT`). Every 15 seconds the
server sweeps the fill alerts (`src/notify/sweep.ts`): for each alert it reads the paper runs of the alert's strategy
version as the screen does, from the exchange's own closed candles, and publishes each fill made at or after the alert
was created, keyed `quant.fill:<alertId>:<runId>:<n>`, then marks it announced. No browser is needed. A crash between the
publish and the mark publishes the same event id again; svc-notify writes one inbox notice per id. The payload carries
`mode: paper`, ids, decimal strings and the message the person's template rendered from the allow-listed fields, never
source code, keys or a balance. An alert keeps its strategy version, never the parameters, so a parameter change (a new
version) leaves it as it was.

## Lifecycle and the promotion gate (AL-lifecycle-01)

A version's stage is its newest stored stage row; before it has one it is derived from its own stored runs (`draft`,
`backtested`, `validated` with a computed `passed` out-of-sample verdict, `paper` with a paper run). `lifecycle.promote`
asks the gate to move a version from `paper` to `candidate`. The gate reads only this account's stored bar backtests and
paper runs of that exact version and the owner's stored criteria (`gate.paperMinutes`, `gate.maxDrawdownPercent`), never
a request field and never a Preview room. A blank criterion refuses `quant.gate_criteria_unset` naming it and writes
nothing. Otherwise the decision is one `quant.gate_decisions` row and, when approved, one `quant.strategy_stages` row,
in one transaction under `quant.stage:<id>:v<n>:paper:candidate:<seq>` (`seq`: the decisions the screen read); the same
key reads its first answer back, and a version already past `paper` refuses `quant.stage_transition_invalid`. A new
version starts again at `draft`. The out-of-sample criteria a new backtest is judged by are the operator's stored value
when one is set (`ops.criteria.set`), else the boot value (`QUANT_OOS_*`). No money moves; nothing here goes live.

## Per-account library (customer contract)

Jurisdiction stays `quant` / `fiat`. The account is never taken from the body
when a session is present.

- Signed-in caller: account id is `principal.sub_account` if the session is a
  sub-account, otherwise `principal.userId`. Do not send `accountId`. If the
  body includes one, it is ignored.
- `studio.save` also requires `clientStrategyId` and `idempotencyKey`.
- A strategy trades by order `blocks` or by signal rules (`modules`, the no-code builder: symbol, bar size, a
  moving-average cross, a sizing rule and optional exits), never both. A blank required input refuses
  `quant.param_unset` or `quant.sizing_rule_unset` naming it; a value outside its range refuses
  `quant.param_out_of_range`. The stored source is generated from the rules; nothing evaluates it.
  A blank key is `quant.client_strategy_id_unset` or `quant.idempotency_key_unset`.
  Replaying the same idempotency key returns the first result. Replaying the
  same client id returns the same strategy and does not add a version.
  `studio.update`, `studio.delete`, `studio.clone`, and `backtest.run` each
  require `idempotencyKey`. Clone also requires a new `clientStrategyId`.
- `studio.list` still requires an explicit `limit` from 1 to 50, and takes an
  optional `cursor`. The response is `{ strategies, nextCursor }`. Deleted
  strategies are absent. `studio.get` returns the head and `versions`.
- Another account's id on get, update, delete, clone, run, and backtest is
  `NOT_FOUND` / `quant.studio_not_found`. The message matches a missing id.
- A service with no principal must be in `STUDIO_SERVICE_ALLOWLIST` (empty
  today) and must send `accountId` (uuid). Otherwise `FORBIDDEN`
  `quant.studio_service_denied` or `BAD_REQUEST` `quant.studio_account_required`.
- `studio.operatorList` needs an admin scope (`admin:read`, `admin:write`,
  `admin:treasury`, or `admin:compliance`). A session without one is refused.
  Rows are metadata only: no `source`, no `blocks`. `quarantineCount` is 0
  on the database path.
- `backtest.run` loads the caller's strategy. Omit `strategyVersion` to run
  the head. A missing, foreign, or deleted strategy is `NOT_FOUND` /
  `quant.studio_not_found`, the same message as a missing id, and that
  refusal is still one run row. The result includes `strategyVersion`.
  `backtest.get({ runId })` returns the stored equity curve, trades, and
  cost evidence to the owner. Another account's run is `quant.run_not_found`.
  An absent cost model is `costs: null`, not zero. The result body is capped
  at 262144 bytes.
- `sandbox.run` and `studio.run` require `idempotencyKey`. A blank key is
  `quant.idempotency_key_unset`. Replay returns the first result.
- `marketplace.claim({ runId, idempotencyKey })` reads pnl from that run.
  A client `pnl` is rejected by the schema. The run must be the caller's,
  finished, and simulated. A repeat returns the first claim. No listing is
  created.
- `ops.runs` and `ops.runCounts` need `admin:read`. A session without it is
  refused. Omit `limit` and `ops.runs` answers `quant.ops_runs_limit_unset`.
  Omit `from` or `to` and `ops.runCounts` names that key. Neither returns
  an equity curve or a trade.
- `studio.clone({ strategyId, clientStrategyId, idempotencyKey })` copies
  the caller's head as version 1 with the name suffixed ` copy`. The same
  client id returns that clone. A deleted or foreign strategy is not found.
  `id` is still accepted as the strategy id.
- Storage is Postgres (`quant.strategies`, `quant.strategy_versions`,
  `quant.write_receipts`, `quant.backtest_runs`, `quant.runs`,
  `quant.claims`) when `DATABASE_URL` and `DATABASE_POOL_MAX` are both set. Neither has a default. If `DATABASE_URL`
  is unset the procedures refuse `quant.database_url_unset`. If the pool max
  is unset they refuse `quant.database_pool_max_unset`. Apply
  `drizzle/0000_quant_strategies.sql` with `pnpm db:migrate` before serving.
  There is no process-memory library on this path. The in-memory repository
  exists for tests. Owner-unknown rows are still quarantined only in the old
  unit-test map; the database refuses a blank account before insert.

The customer app can save, list, get, update, and delete for a signed-in
session without sending `accountId`. It must send `clientStrategyId` on
create and `idempotencyKey` on every write. A restart keeps the library.
Another account's id is not found. `backtest.run` is no longer anonymous:
it needs the same session and a strategy that account still has.

HTTP: `GET /health` (process liveness) · `GET /ready` — process `ready: true`; isolate is **not** sold as `wired` when the lake is `missingLake()` (`lake: missing`, `refuse: quant.backtest_lake_missing`). Sandbox capabilities still name the VM separately.

## Events

**None.** This service publishes and consumes nothing.

## Ledger

This service holds no balances and posts no ledger transactions. The internal
book is paper: starting cash is a caller-supplied decimal string, marks are
fixture prices, PnL is computed from fills in that run.

## Paper orders (AL-orders-01, AL-orders-02, AL-orders-03)

A sandbox run's `oms` places orders on the paper book, never the ledger: `buy` and `sell` (market), `limitBuy` and
`limitSell` (symbol, qty, limit, time in force `gtc` or `ioc`), `cancel(id)`, `setPyramiding(n)` and
`reverse(symbol, signedTarget)`. Each call returns `{ id, status, reason }` to the strategy, and the run's `events` list
every order's events in order: `new`, `accepted`, `filled`, `rejected`, `cancel_pending`, `cancelled`.

- A quantity of zero or less is `rejected` with `quantity invalid`; a bad limit `price invalid`; an unknown time in
  force `time in force invalid`.
- Pre-trade checks: a buy whose notional plus fee is more than the free cash (cash less what resting buys hold) is
  `insufficient cash`, with `notional`, `fee` and `cash` on the event; a sell is checked against the position less what
  resting sells hold (`exceeds position`); a sell with nothing held is `no short rule` (spot paper has none).
- Pyramiding `n` refuses an entry past the `n`th in one position with `limit hit`; a flat position counts from one again.
  A resting limit buy counts as an entry from the moment it rests until it fills or is cancelled.
- A reversal is two legs, each checked on its own: the close, then the open on the other side.
- After the script, resting limits meet a TEST price path once (`TEST_TICKS`, returned as `ticks` labelled TEST): a
  buy fills at a tick at or below its limit, a sell at or above. It is a fixture, never a feed.
- The fee is `QUANT_PAPER_FEE_BPS`, an owner value. Blank refuses every order `quant.paper_fee_unset`.

## Kill-switch

`module.quant` at the edge (`/api/quant`). Flag `quant.sandbox` is rollout plan
only; the live halt is the edge kill.

## Residual

Venue Vault is trade-only when `QUANT_VENUE_VAULT` is set. Unset →
`quant.venue_vault_unset` on venue OMS calls. Internal book still runs. The
boot lake is `missingLake()` until a real fills port is injected.

## Risk disclosure (AL-risk-02)

The owner and the lawyers supply the wording; this service never writes any. An operator publishes it with
`ops.disclosure.publish` (`admin:write`, a reason and a business key); each publish is the next version and is the audit
row. Until one is published, `disclosure.current` answers `published: false` and `disclosure.accept` refuses
`quant.disclosure_unset`. An acceptance is for one strategy version and one disclosure version, written once under
`quant.disclose:<strategyId>:v<version>:<disclosureVersion>` for the signed-in account; a new strategy version or a new
disclosure version needs a new one, and an older disclosure version refuses `quant.disclosure_version_stale`. Another
account's strategy, a version that does not exist and a deleted strategy all read as `quant.studio_not_found`. The deploy
and publish doors of later slices read the acceptance; nothing here starts a live run. Rows are append-only; the counts
view carries no account, strategy or text.

## Shared results (AL-report-03)

`studio.save` and `studio.update` keep an optional release note with the version they write. `QUANT_RELEASE_NOTE_MAX`
is the owner's length cap for it (1 to 2000). Blank, a save with a note refuses `quant.release_note_limit_unset`; a save
without one still works. A note over the cap refuses `quant.params_invalid` naming `releaseNote`. A replayed save answers
with the note its first press stored. `backtest.history` takes an optional `strategyId` and then lists only that
strategy's runs, each with the version it ran.

`backtest.report` builds the print document from the stored run on each read. It does not write a row.

`result.share.create` stores one active link per run under `result.share:<runId>:<seq>`, where `seq` is the link count
`result.share.get` returned. The token is a secret, hashed at rest, and is returned only by the call that inserts the
row. A repeat of that key, including a reply that was lost, returns the same link without the token. To replace a lost
token, revoke and create with the next count. Nothing is left half-written: the insert is one transaction, and a crash
after it is cleared by that revoke and the next seq.

`QUANT_SHARE_RATE` and `QUANT_SHARE_WINDOW_SEC` are the owner's cap on public reads of an active link, counted on that
link's own bucket. Blank refuses `quant.share_rate_unset` or `quant.share_window_unset`; neither is filled in. Zero rate
refuses a read of an active link. A revoked token and an unknown token both answer `quant.share_not_found` and are not
counted, including when the rate is zero and when other misses have already filled a bucket. `QUANT_EMBED_ORIGINS` is the
frame list. Blank refuses only `result.share.embed` (`quant.embed_origins_unset`); the link still opens. The public read
returns the result, the historical-simulation label, the checks and the coverage. It does not return an account, the
strategy source or the run key.

## Quotas by plan (AL-limits-01)

A quota profile is a name with one limit per resource: saved strategies, versions per strategy, concurrent runs, paper
runs, stored runs, stored log lines, source and result storage in bytes, collaborators per strategy and notifications per
day. Each limit is an owner value. A blank limit refuses `quant.quota_unset` naming the resource; `0` refuses every
create of it. An account is attached to a profile by `ops.quota.assign` (`admin:write`, a reason, an audit row); without
one, `QUANT_DEFAULT_QUOTA_PROFILE` applies, and while that is blank every counted write refuses
`quant.quota_profile_unset`. `ops.quota.set` (`admin:write`, a reason, keyed) sets one limit; `ops.quota.profile`
(`admin:read`) reads a profile. A profile is a name, not a price: tiers, pricing and billing are not here.

Counted writes are `studio.save` and `studio.clone` (a strategy, its first version and its source bytes),
`studio.update` (a version and its source bytes), `studio.restore` (a strategy back from the recycle bin) and every run
an account starts (a stored run, a running one and at least one byte). Each locks the account's counters, counts from
the stored rows and writes in one transaction, so a count can't drift and two writes racing at the limit can't both
pass. At the limit the write refuses `quant.quota_exceeded`: `<resource>: <used> used of <limit> allowed`. A replay
under the same key reads its stored answer and is never counted again. `quota.get` shows the caller the profile that
applies and each resource's usage against its limit, or null ("not set"). Nothing stores log lines apart from a run's
result, collaborators or notices yet, so those counts read zero.

`QUANT_TEST_QUOTA_SEED` is for the local and CI stack only: a JSON profile whose name starts with TEST, inserted once
and never over a row an operator set.
