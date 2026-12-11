import {
  accountRulesFor,
  BAR_BACKTEST_KEY_PREFIX,
  type StoredBacktest,
  isBarBacktest,
  prepareBacktest,
  presentBacktest,
  readStoredBacktest,
  readWindowBars,
  runOnBars,
} from '../engine/run.js';
import { type BacktestCostModel } from '@intafaced/quant-honesty';
import {
  QUANT_MONTECARLO_MIN_TRADES_UNSET,
  QUANT_MONTECARLO_RUNS_UNSET,
  QUANT_RUN_IMMUTABLE,
  QUANT_RUN_NOT_FOUND,
  QUANT_CHANCE_P_VALUE_UNSET,
  QUANT_SEARCH_INVALID,
  QuantError,
} from '../errors.js';
import { QUANT_RUN_LABEL_MAX } from '@intafaced/contracts/quant-algo';
import { publicJurisdictionProcedure, router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  QUANT_BACKTEST_ACCOUNT_RULES,
  QUANT_BACKTEST_FEE,
  QUANT_BACKTEST_HISTORY,
  QUANT_BACKTEST_MONTE_CARLO,
  QUANT_BACKTEST_RENAME,
  QUANT_BACKTEST_RESULT,
  QUANT_BACKTEST_RUN,
  QUANT_BACKTEST_START,
  QUANT_BACKTEST_SEARCH,
  QUANT_BACKTEST_CHANCE,
} from '@intafaced/contracts/quant-backtest-procedures';
import type { QuantBacktestInput, QuantBacktestResult, QuantSearchResult } from '@intafaced/contracts/quant-algo';
import { createHash } from 'node:crypto';
import { returnOf } from '../engine/checks.js';
import { chanceTogether, searchPairs } from '../engine/search.js';
import { QUANT_BACKTEST_REPORT } from '@intafaced/contracts/quant-result-share-procedures';
import { type QuantContext, claimKeyIdempotency } from '../key-api/key-api.js';
import { type RunResultBody } from '../runs/types.js';
import { backtestBodyOf, runBacktest } from '../backtest/run.js';
import { formatAmount } from '@intafaced/ledger-client/money';
import { idempotencyConflict, requireIdempotencyKey } from '../studio/keys.js';
import { monteCarlo } from '../backtest/montecarlo.js';
import { reportOf } from '../report/document.js';
import { trackRun } from '../runs/track.js';
import { verdictCriteriaOf } from '../lifecycle/gate.js';
import { withQuantSpan } from '../tracing.js';
import { z } from 'zod';
import { quantRefusal, toTrpc, runDetailOutput, accountField, missingStrategy, type QuantCore } from './core.js';

/** Every call but `get` is mounted from its record (`@intafaced/contracts/quant-backtest-procedures`). */
export function backtestRoutes(core: QuantCore) {
  const {
    deps,
    strategies,
    keyIdempotency,
    runs,
    lake,
    history,
    fees,
    now,
    judgement,
    lifecycle,
    equityStopOf,
    replayOf,
    accountOf,
    ownedBar,
  } = core;

  /**
   * One bar backtest of a saved version, as `backtest.start` runs it. A search variant passes its own averages and the
   * number of trials it counts for: every variant of one search counts all of the search's trials (J-algo-dev-02 #8).
   */
  /** A key's call sends an Idempotency-Key; the same key for a different request runs nothing (J-algo-dev-14 #4). */
  const claimKey = (ctx: unknown, accountId: string, call: { readonly procedure: string; readonly input: unknown }) =>
    claimKeyIdempotency(ctx as QuantContext, accountId, call.procedure, call.input, keyIdempotency, new Date(now()));

  async function startOne({
    accountId,
    input,
    search = null,
    trials = null,
  }: {
    readonly accountId: string;
    readonly input: QuantBacktestInput;
    readonly search?: { readonly searchKey: string; readonly fast: string; readonly slow: string } | null;
    readonly trials?: number | null;
  }): Promise<QuantBacktestResult> {
    const found = await strategies.get({ accountId, id: input.strategyId });
    const version = found && !found.deletedAt ? found.versions.find((row) => row.version === input.strategyVersion) : undefined;
    if (!found || !version) missingStrategy();
    const prepared = await prepareBacktest(
      input,
      {
        id: found.id,
        version: version.version,
        modules: version.modules,
        risk: version.risk,
        equityStop: await equityStopOf(accountId, found.id),
        search,
      },
      fees,
      now(),
      // The owner's out-of-sample criteria as they stand now: an operator's stored value wins over the boot one.
      { ...judgement, criteria: verdictCriteriaOf(await lifecycle.criteria(), judgement.criteria) },
    );
    // What this request sent that only the service may set is named on the answer, also when it replays a run.
    const withRun = async (result: StoredBacktest) => {
      const row = await runs.replay(accountId, prepared.key);
      return presentBacktest({ ...result, ignoredInputs: [...prepared.ignoredInputs] }, row?.id ?? '');
    };
    const prior = await runs.replay(accountId, prepared.key);
    if (prior?.finished && prior.outcome === 'ok') {
      // A stored result is read back, never run again; one that no longer reads is refused, not replaced.
      const stored = readStoredBacktest(prior.response);
      if (!stored) throw new QuantError(QUANT_RUN_IMMUTABLE, 'run — its stored result cannot be read; it is not run again');
      return withRun(stored);
    }
    // Bars are read before the run row, so a history read that fails stores nothing and the same key can run later.
    const bars = await readWindowBars(prepared, history);
    const result = await trackRun(
      runs,
      {
        userId: accountId,
        idempotencyKey: prepared.key,
        kind: 'backtest',
        strategyId: found.id,
        strategyVersion: version.version,
      },
      async () => {
        // This run is one more variant: the account's earlier distinct runs of the family, and this one.
        const earlier = await runs.variantCount({
          userId: accountId,
          strategyId: found.id,
          symbol: prepared.rules.symbol,
          barSize: prepared.rules.barSize,
          keyPrefix: BAR_BACKTEST_KEY_PREFIX,
        });
        return runOnBars(prepared, bars, trials ?? earlier + 1);
      },
      (value, err) => ({
        detail: err
          ? null
          : {
              equityCurve: value.equity,
              trades: value.trades.map((trade) => ({ ts: trade.ts, symbol: value.symbol, qty: trade.qty, price: trade.price })),
              costs: null,
              pnl: value.totals.net,
              simulated: true,
              live: false,
              environment: 'backtest',
              kind: 'simulated',
              claimLabel: value.claimLabel,
            },
        response: err ? null : value,
      }),
    );
    return withRun(result);
  }
  return router({
    run: mountRecord(
      QUANT_BACKTEST_RUN,
      async ({ input, ctx }) =>
        withQuantSpan('quant.backtest.run', { language: 'fills' }, async () => {
          try {
            const accountId = accountOf(ctx, input.accountId);
            const prior = await replayOf(accountId, input.idempotencyKey);
            if (prior?.operation === 'backtest') return prior.response;
            if (prior) idempotencyConflict(prior.operation);
            const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
            const found = await strategies.get({ accountId, id: input.strategyId });
            const resolved =
              found == null
                ? null
                : input.strategyVersion == null
                  ? found.version
                  : (found.versions.find((row) => row.version === input.strategyVersion)?.version ?? null);
            let recorded: RunResultBody | null = null;
            return await trackRun(
              runs,
              {
                userId: accountId,
                idempotencyKey,
                kind: 'backtest',
                strategyId: input.strategyId,
                strategyVersion: resolved ?? input.strategyVersion ?? null,
              },
              async () => {
                if (!found || resolved == null) missingStrategy();
                const ran = runBacktest(
                  {
                    strategyId: found.id,
                    strategyVersion: resolved,
                    symbol: input.symbol,
                    walkForward: input.walkForward,
                    outOfSampleStatus: input.outOfSampleStatus,
                    costModel: input.costModel as BacktestCostModel | null | undefined,
                    strategyVariantCount: input.strategyVariantCount,
                    environment: input.environment,
                    presentedAs: input.presentedAs,
                    cash: found.cash,
                  },
                  lake,
                );
                recorded = backtestBodyOf(ran);
                return strategies.saveBacktest({
                  accountId,
                  idempotencyKey,
                  strategyId: found.id,
                  strategyVersion: resolved,
                  symbol: input.symbol,
                  result: ran,
                });
              },
              (_value, err) => ({
                detail: err && typeof err === 'object' ? (backtestBodyOf(err) ?? recorded) : recorded,
                response: err ? null : _value,
              }),
            );
          } catch (err) {
            toTrpc(err);
          }
        }),
      quantRefusal,
    ),

    get: publicJurisdictionProcedure('quant', 'fiat')
      .input(z.object({ runId: z.string().min(1), ...accountField }))
      .output(runDetailOutput)
      .query(async ({ input, ctx }) => {
        try {
          const userId = accountOf(ctx, input.accountId);
          const row = await runs.get({ userId, id: input.runId });
          if (!row) throw new QuantError(QUANT_RUN_NOT_FOUND, 'run not found');
          return {
            runId: row.id,
            kind: row.kind,
            strategyId: row.strategyId,
            strategyVersion: row.strategyVersion,
            started: row.started,
            finished: row.finished,
            outcome: row.outcome,
            equityCurve: row.detail?.equityCurve?.map((point) => ({ ts: point.ts, equity: point.equity })) ?? null,
            trades:
              row.detail?.trades?.map((trade) => ({ ts: trade.ts, symbol: trade.symbol, qty: trade.qty, price: trade.price })) ?? null,
            costs: row.detail?.costs
              ? {
                  fees: row.detail.costs.fees ? { kind: row.detail.costs.fees.kind, source: row.detail.costs.fees.source } : null,
                  slippage: row.detail.costs.slippage
                    ? { kind: row.detail.costs.slippage.kind, source: row.detail.costs.slippage.source }
                    : null,
                  latency: row.detail.costs.latency
                    ? { kind: row.detail.costs.latency.kind, source: row.detail.costs.latency.source }
                    : null,
                }
              : null,
            pnl: row.detail?.pnl ?? null,
          };
        } catch (err) {
          toTrpc(err);
        }
      }),

    /** The published rate a bar backtest of this symbol charges, with the schedule version. Read only. */
    fee: mountRecord(
      QUANT_BACKTEST_FEE,
      async ({ input }) => {
        try {
          const symbol = input.symbol.trim();
          const fee = await fees.fee(symbol);
          return { symbol, version: fee.version, makerBps: fee.makerBps, takerBps: fee.takerBps };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    /** The simulated account's published margin rules (ENGINE RK-5), read only; a blank one reads null. */
    // The venue's rules for the market, read from it now, and our warning beside them (J-algo-dev-02 #5).
    accountRules: mountRecord(QUANT_BACKTEST_ACCOUNT_RULES, ({ input }) => accountRulesFor(judgement.account, input.symbol), quantRefusal),

    /**
     * Runs a saved signal-rules version on the exchange's own closed bars (AL-backtest-01, AL-backtest-02). The run key
     * is derived from everything that decides the result, so the same inputs read back the same stored run and a lost
     * reply is answered by pressing Run again. A refusal before the engine stores no row.
     */
    start: mountRecord(
      QUANT_BACKTEST_START,
      async ({ input, ctx }) =>
        withQuantSpan('quant.backtest.start', { language: 'rules' }, async () => {
          try {
            const accountId = accountOf(ctx, input.accountId);
            // A key sends an Idempotency-Key; the same key for a different request runs nothing (J-algo-dev-14 #4).
            await claimKey(ctx, accountId, { procedure: 'backtest.start', input });
            return await startOne({ accountId, input });
          } catch (err) {
            toTrpc(err);
          }
        }),
      quantRefusal,
    ),

    /**
     * A search over the signal's averages (J-algo-dev-02 #8): each fast and slow pair with fast under slow, run in full
     * and stored like any backtest, one after another. Every variant counts all the search's trials, so its checks
     * deflate the Sharpe for every one. A pair already run reads back its stored run.
     */
    search: mountRecord(
      QUANT_BACKTEST_SEARCH,
      async ({ input, ctx }) =>
        withQuantSpan('quant.backtest.search', { language: 'rules' }, async () => {
          try {
            const accountId = accountOf(ctx, input.accountId);
            await claimKey(ctx, accountId, { procedure: 'backtest.search', input });
            const { grid, ...run } = input;
            const pairs = searchPairs(grid);
            const found = await strategies.get({ accountId, id: input.strategyId });
            const version = found && !found.deletedAt ? found.versions.find((row) => row.version === input.strategyVersion) : undefined;
            if (!found || !version) missingStrategy();
            if (!version.modules) {
              throw new QuantError(QUANT_SEARCH_INVALID, 'search — a search varies signal rules; this version trades by order blocks');
            }
            const before = await runs.variantCount({
              userId: accountId,
              strategyId: found.id,
              symbol: version.modules.symbol.trim(),
              barSize: version.modules.barSize,
              keyPrefix: BAR_BACKTEST_KEY_PREFIX,
            });
            // Named by what it tried, not by the strategy's id, so the same search of the same inputs has the same key.
            const searchKey = createHash('sha256')
              .update(JSON.stringify([{ ...run, strategyId: null, accountId: null }, pairs]))
              .digest('hex')
              .slice(0, 12);
            const variants: QuantSearchResult['variants'] = [];
            for (const pair of pairs) {
              const result = await startOne({ accountId, input: run, search: { searchKey, ...pair }, trials: before + pairs.length });
              variants.push({
                runId: result.runId,
                ...pair,
                variantCount: result.variantCount,
                returnPercent: returnOf(result.totals),
                verdict: result.verdict.status,
              });
            }
            return { searchKey, variants };
          } catch (err) {
            toTrpc(err);
          }
        }),
      quantRefusal,
    ),

    /**
     * Stored runs of the caller's checked against chance together (J-algo-dev-02 #8): each run's p-value is the largest
     * of its chance tests, Holm-corrected for how many runs are checked. Over the owner's maximum, a run is not
     * distinguishable from chance. Nothing is stored.
     */
    chance: mountRecord(
      QUANT_BACKTEST_CHANCE,
      async ({ input, ctx }) => {
        try {
          const userId = accountOf(ctx, input.accountId);
          const maxPValue = verdictCriteriaOf(await lifecycle.criteria(), judgement.criteria).maxPValue;
          if (maxPValue === null) {
            throw new QuantError(QUANT_CHANCE_P_VALUE_UNSET, 'maximum p-value — the owner has not set it; nothing is assumed');
          }
          const ids = [...new Set(input.runIds)];
          const read = [];
          for (const id of ids) {
            const row = await runs.get({ userId, id });
            const stored = row && isBarBacktest(row) ? readStoredBacktest(row.response) : null;
            if (!row || !stored) throw new QuantError(QUANT_RUN_NOT_FOUND, `run ${id} not found`);
            read.push(presentBacktest(stored, row.id));
          }
          return chanceTogether(read, maxPValue);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    /** A stored bar backtest of the caller's own. Another account's run reads as not found. */
    result: mountRecord(
      QUANT_BACKTEST_RESULT,
      async ({ input, ctx }) => {
        try {
          const userId = accountOf(ctx, input.accountId);
          const row = await runs.get({ userId, id: input.runId });
          const stored = row && isBarBacktest(row) ? readStoredBacktest(row.response) : null;
          if (!row || !stored) throw new QuantError(QUANT_RUN_NOT_FOUND, 'run not found');
          return presentBacktest(stored, row.id);
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    /**
     * Monte Carlo resampling of one finished bar backtest of the caller's (RC-algo-dev-04; J-algo-dev-16 #3): the
     * owner's path count and fewest round trips, the caller's seed. Deterministic, so the same run, count and seed
     * read back the same distribution every time; nothing is stored and nothing moves.
     */
    monteCarlo: mountRecord(
      QUANT_BACKTEST_MONTE_CARLO,
      async ({ input, ctx }) => {
        try {
          const userId = accountOf(ctx, input.accountId);
          const row = await runs.get({ userId, id: input.runId });
          const stored = row && isBarBacktest(row) ? readStoredBacktest(row.response) : null;
          if (!row || !stored) throw new QuantError(QUANT_RUN_NOT_FOUND, 'run not found');
          const owner = deps.monteCarlo ?? { runs: null, minTrades: null };
          if (owner.runs === null) {
            throw new QuantError(QUANT_MONTECARLO_RUNS_UNSET, 'QUANT_MONTECARLO_RUNS — how many paths a resampling draws is not set');
          }
          if (owner.minTrades === null) {
            throw new QuantError(
              QUANT_MONTECARLO_MIN_TRADES_UNSET,
              'QUANT_MONTECARLO_MIN_TRADES — the fewest round trips a run needs to be resampled is not set',
            );
          }
          const floor = stored.strategyId ? await equityStopOf(userId, stored.strategyId) : null;
          const result = monteCarlo({
            trades: stored.trades,
            startCash: stored.totals.startCash,
            ruinLevel: floor ? formatAmount(floor.floor) : null,
            runs: owner.runs,
            seed: input.seed,
            minTrades: owner.minTrades,
          });
          return {
            runId: row.id,
            ...result,
            startCash: stored.totals.startCash,
            simulated: true as const,
            live: false as const,
            claimLabel: 'Simulated resampling of a historical simulation — not a forecast' as const,
          };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    /** The caller's own bar backtests, newest first, with label, version and outcome (AL-backtest-03). */
    history: mountRecord(
      QUANT_BACKTEST_HISTORY,
      async ({ input, ctx }) => {
        try {
          const userId = accountOf(ctx, input.accountId);
          const cursor = input.cursor?.trim() ? input.cursor.trim() : null;
          const page = await runs.history({
            userId,
            kind: 'backtest',
            keyPrefix: BAR_BACKTEST_KEY_PREFIX,
            limit: input.limit,
            cursor,
            strategyId: input.strategyId ?? null,
          });
          return {
            runs: page.runs.map((row) => ({
              runId: row.id,
              strategyId: row.strategyId,
              strategyVersion: row.strategyVersion,
              started: row.started,
              finished: row.finished,
              outcome: row.outcome,
              label: row.label,
            })),
            nextCursor: page.nextCursor,
          };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    /**
     * Names one of the caller's own runs. The same label again changes nothing; the run and its stored result are
     * never touched. Another account's run reads as not found.
     */
    rename: mountRecord(
      QUANT_BACKTEST_RENAME,
      async ({ input, ctx }) => {
        try {
          const userId = accountOf(ctx, input.accountId);
          const label = input.label.trim();
          if (!label || label.length > QUANT_RUN_LABEL_MAX) {
            throw new QuantError('quant.params_invalid', `label — a run label is 1 to ${QUANT_RUN_LABEL_MAX} characters`);
          }
          const row = await runs.get({ userId, id: input.runId });
          if (!row || !isBarBacktest(row)) throw new QuantError(QUANT_RUN_NOT_FOUND, 'run not found');
          const saved = await runs.setLabel({ userId, runId: row.id, label });
          return { runId: row.id, label: saved.label };
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),

    /** The print document of one of the caller's own bar backtests (AL-report-03), mounted from its record. Derived on read. */
    report: mountRecord(
      QUANT_BACKTEST_REPORT,
      async ({ input, ctx }) => {
        try {
          const owned = await ownedBar(accountOf(ctx, input.accountId), input.runId);
          return reportOf(presentBacktest(owned.stored, owned.id));
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),
  });
}
