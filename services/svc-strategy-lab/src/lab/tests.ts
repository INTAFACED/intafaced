import { randomUUID } from 'node:crypto';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import {
  INTERVAL_MS,
  NOT_A_PROMISE,
  type Loss,
  type MoneyReport,
  type Strategy,
  type TestReply,
  type TestRequest,
  type Trade,
  type testsReplySchema,
} from '@intafaced/strategy-lab-contract';
import type { z } from 'zod';
import type { AppFee } from '../env.js';
import { need } from '../fx.js';
import { canonical, sha256 } from '../format/check.js';
import type { Coins } from '../market/coins.js';
import { candlesOf, fundingOf, loadCandleSet, sourceById } from '../market/history.js';
import { workOut, type WorkedOut } from '../engine/work-out.js';
import type { Costs } from '../engine/run.js';
import { judge, type Facts } from '../engine/trust.js';
import { Refusal, messageOf, refusalFrom } from '../refusal.js';
import { stopPoint } from '../stop-point.js';
import { jsonb, lockAccount, type Db, type Sql } from '../store/db.js';
import { OURS, ideaRow, type IdeaRow, isId, noUnseenOf, notFound, refuseTooMany, triesOn } from './ideas.js';

type TestsReply = z.infer<typeof testsReplySchema>;

interface Whose {
  readonly accountId: string;
  readonly kind: 'try' | 'final';
}

/** A test nobody has worked on for this long belonged to a process that is gone. */
const LEFT_ALONE_SECONDS = 30;
const MOST_ATTEMPTS = 3;
const AT_ONCE_PER_ACCOUNT = 2;
/** One more than one account can have, so its slow code never holds up everybody else. */
const AT_ONCE = AT_ONCE_PER_ACCOUNT + 1;

interface TestRow {
  id: string;
  account_id: string;
  idea_id: string;
  strategy_id: string;
  coin: string;
  kind: 'try' | 'final';
  try_number: number;
  money: string;
  venue_fee_bps: string;
  app_fee_bps: string;
  app_fee_label: string;
  spread_bps: string;
  slippage_bps: string;
  delay_ms: number;
  state: 'running' | 'done' | 'failed';
  attempts: number;
  failure_code: string | null;
  failure_detail: string | null;
  report: MoneyReport | null;
  facts: Facts | null;
  skipped: { at: string; why: string }[] | null;
  skipped_count: number | null;
  curve: { at: string; money: string; held: string }[] | null;
  loss: Loss | null;
  started_at: Date;
}
const COLUMNS = `t.id, t.account_id, t.idea_id, t.strategy_id, t.coin, t.kind, t.try_number, trim_scale(t.money)::text AS money,
  trim_scale(t.venue_fee_bps)::text AS venue_fee_bps, trim_scale(t.app_fee_bps)::text AS app_fee_bps, t.app_fee_label,
  trim_scale(t.spread_bps)::text AS spread_bps, trim_scale(t.slippage_bps)::text AS slippage_bps, t.delay_ms, t.state, t.attempts,
  t.failure_code, t.failure_detail, t.report, t.facts, t.skipped, t.skipped_count, t.curve, t.loss, t.started_at`;

export const costsOf = (r: Pick<TestRow, 'venue_fee_bps' | 'app_fee_bps' | 'spread_bps' | 'slippage_bps' | 'delay_ms'>): Costs => ({
  venueFeeBps: parseAmount(r.venue_fee_bps),
  appFeeBps: parseAmount(r.app_fee_bps),
  spreadBps: parseAmount(r.spread_bps),
  slippageBps: parseAmount(r.slippage_bps),
  delayMs: r.delay_ms,
});

const plain = (x: string): string => formatAmount(parseAmount(x));

/** Every cost by name. A blank one is not zero. */
function completeCosts(
  request: Pick<TestRequest, 'costs'>,
  spanMs: number,
): { venueFeeBps: string; spreadBps: string; slippageBps: string; delayMs: number } {
  const { venueFeeBps, spreadBps, slippageBps, delayMs } = request.costs;
  if (venueFeeBps === undefined || spreadBps === undefined || slippageBps === undefined || delayMs === undefined) {
    const blank = Object.entries({
      "the venue's fee": venueFeeBps,
      'the spread': spreadBps,
      'the slippage': slippageBps,
      'the delay': delayMs,
    })
      .filter(([, v]) => v === undefined)
      .map(([name]) => name);
    throw new Refusal('lab.cost_unset', `${blank.join(', ')}: not given. Write 0 if you mean that there is none`);
  }
  if (delayMs >= spanMs) throw new Refusal('lab.input_invalid', 'the delay must be shorter than a candle');
  for (const [name, bps] of [
    ['fee', venueFeeBps],
    ['spread', spreadBps],
    ['slippage', slippageBps],
  ] as const) {
    if (parseAmount(bps) > parseAmount('1000'))
      throw new Refusal('lab.input_invalid', `the ${name} is given in hundredths of a percent; ${bps} would be over 10%`);
  }
  return { venueFeeBps, spreadBps, slippageBps, delayMs };
}

type Log = (message: string, detail?: unknown) => void;

export class Tests {
  /** Tests being worked out here, or being looked for. */
  private taken = 0;
  private readonly waiting = new Map<string, Set<() => void>>();
  private stopped = false;

  private readonly sql: Sql;
  private readonly appFee: AppFee | null;
  private readonly perHour: number;
  private readonly log: Log;
  private readonly coins: Pick<Coins, 'listed' | 'widestStop'>;

  constructor(parts: {
    readonly sql: Sql;
    readonly appFee: AppFee | null;
    readonly perHour: number;
    readonly log: Log;
    readonly coins: Pick<Coins, 'listed' | 'widestStop'>;
  }) {
    ({ sql: this.sql, appFee: this.appFee, perHour: this.perHour, log: this.log, coins: this.coins } = parts);
  }

  /** What can be refused by looking at the request alone. */
  private refuseEarly(
    request: Pick<TestRequest, 'money' | 'costs'>,
    spanMs: number,
  ): { costs: ReturnType<typeof completeCosts>; appFee: AppFee } {
    const costs = completeCosts(request, spanMs);
    const { appFee } = this;
    if (appFee === null)
      throw new Refusal(
        'lab.app_fee_unset',
        "INTAFACED's app fee is not set (LAB_APP_FEE_BPS), and a test without it would look better than the truth",
      );
    if (parseAmount(request.money) < parseAmount('10'))
      throw new Refusal('lab.input_invalid', 'start with at least $10: the venue takes no smaller order');
    if (parseAmount(request.money) > parseAmount('1000000000'))
      throw new Refusal('lab.input_invalid', 'at most $1,000,000,000: no market here would take more');
    return { costs, appFee };
  }
  private async refuseBusy(db: Db, accountId: string): Promise<void> {
    await refuseTooMany(db, 'tests', { accountId, perHour: this.perHour });
    const [running] = await db<{ n: number }[]>`SELECT count(*)::int AS n FROM tests WHERE account_id = ${accountId} AND state = 'running'`;
    if ((running?.n ?? 0) >= AT_ONCE_PER_ACCOUNT)
      throw new Refusal('lab.busy', 'two of your tests are still being worked out. Wait for one of them');
  }
  /** For a caller that has much to read first. It is asked again when the test is stored. */
  async wouldTake(accountId: string): Promise<void> {
    await this.refuseBusy(this.sql, accountId);
  }
  /** What makes two tests of one period the same: the strategy, the money and every cost. Refuses what no test can be made of. */
  specOf(
    strategyHash: string,
    request: Pick<TestRequest, 'money' | 'costs'>,
    spanMs: number,
  ): { costs: ReturnType<typeof completeCosts>; appFee: AppFee; specHash: string } {
    const { costs, appFee } = this.refuseEarly(request, spanMs);
    return {
      costs,
      appFee,
      specHash: sha256(
        canonical([
          strategyHash,
          plain(request.money),
          plain(costs.venueFeeBps),
          formatAmount(appFee.bps),
          plain(costs.spreadBps),
          plain(costs.slippageBps),
          costs.delayMs,
        ]),
      ),
    };
  }

  /** Stores the try before anything is worked out, so it counts whatever happens next. The same test again gives the same row. */
  ask({ ideaId, ...whose }: Whose & { readonly ideaId: string }, request: TestRequest): Promise<TestReply> {
    return this.askAfter(whose, request, async () => ({ ideaId, strategyId: request.strategyId }));
  }
  /** `prepare` makes or finds the idea and the strategy in the same transaction, so nothing of it is left when the test is refused. */
  async askAfter(
    { accountId, kind }: Whose,
    request: Pick<TestRequest, 'money' | 'costs'>,
    prepare: (tx: Db) => Promise<{ ideaId: string; strategyId: string }>,
  ): Promise<TestReply> {
    // With the first list of the markets comes how far away a stop may be.
    await this.coins.listed();
    const stored = await this.sql.begin(async (tx) => {
      await lockAccount(tx, accountId);
      const { ideaId, strategyId } = await prepare(tx);
      const idea = await ideaRow(tx, accountId, ideaId);
      if (!isId(strategyId)) throw notFound('strategy');
      const [strategy] = await tx<
        { hash: string; strategy: Strategy }[]
      >`SELECT hash, strategy FROM strategies WHERE id = ${strategyId} AND account_id = ${accountId}`;
      if (!strategy) throw notFound('strategy');
      const spanMs = Number(idea.span_ms);
      if (strategy.strategy.coin !== idea.coin || INTERVAL_MS[strategy.strategy.interval] !== spanMs) {
        throw new Refusal(
          'lab.market_differs',
          `the strategy is for ${strategy.strategy.coin} ${strategy.strategy.interval}; this period holds other candles`,
        );
      }
      const { coin, stopPercent } = strategy.strategy;
      const widest = this.coins.widestStop(coin);
      if (widest !== null && parseAmount(stopPercent) > parseAmount(widest))
        throw new Refusal(
          'lab.stop_too_wide',
          `on ${coin} only the money set aside for a trade stands behind it, so the exchange can close it by force before a stop at ${stopPercent}% is met. There a stop holds up to ${widest}%`,
          { problems: [{ line: null, text: '', why: `on ${coin} a stop holds up to ${widest}%` }] },
        );
      const { costs, appFee, specHash } = this.specOf(strategy.hash, request, spanMs);
      const [known] = await tx<{ id: string; spec_hash: string; failure_code: string | null }[]>`
        SELECT id, spec_hash, failure_code FROM tests WHERE idea_id = ${ideaId} AND kind = ${kind} AND ${kind === 'final' ? tx`true` : tx`spec_hash = ${specHash}`}`;
      const hasBroken = known?.failure_code === OURS;
      if (known !== undefined && !hasBroken) {
        if (known.spec_hash !== specHash)
          throw new Refusal('lab.held_back_used', 'the held-back period of this idea was opened for another test. It opens once');
        return { id: known.id, repeated: true };
      }
      await this.refuseBusy(tx, accountId);
      // It broke on our side and nobody has seen anything of it, so this is the first time, under the same number.
      const id = known?.id ?? randomUUID();
      if (hasBroken) await tx`DELETE FROM tests WHERE id = ${id}`;
      if (kind === 'final') await this.openHeldBack(tx, idea, specHash);
      const { here } = await triesOn(tx, accountId, idea.coin);
      await tx`
        INSERT INTO tests (id, account_id, idea_id, strategy_id, coin, kind, spec_hash, try_number, money, venue_fee_bps, app_fee_bps, app_fee_label, spread_bps, slippage_bps, delay_ms)
        VALUES (${id}, ${accountId}, ${ideaId}, ${strategyId}, ${idea.coin}, ${kind}, ${specHash}, ${kind === 'try' ? here + 1 : Math.max(1, here)}, ${plain(request.money)},
                ${plain(costs.venueFeeBps)}, ${formatAmount(appFee.bps)}, ${appFee.label}, ${plain(costs.spreadBps)}, ${plain(costs.slippageBps)}, ${costs.delayMs})`;
      return { id, repeated: false };
    });
    stopPoint(kind === 'final' ? 'final-stored' : 'test-stored');
    void this.look().catch((error: unknown) => this.log('looking for tests failed', messageOf(error)));
    // The front door gives up after 15 seconds. Whoever is told `running` asks again: the test goes on without them.
    await this.finished(stored.id, 8_000);
    return { ...(await this.read(accountId, stored.id)), repeated: stored.repeated };
  }

  /** The days go into the table of seen days in the same transaction as the test. Its primary key is what makes "once" true. */
  private async openHeldBack(tx: Db, idea: IdeaRow, specHash: string): Promise<void> {
    const { id: ideaId, account_id: accountId } = idea;
    if (idea.held_set === null) throw new Refusal('lab.held_back_none', 'this idea was made without a held-back period');
    const [tried] = await tx`SELECT 1 FROM tests WHERE idea_id = ${ideaId} AND kind = 'try' AND state = 'done' AND spec_hash = ${specHash}`;
    if (!tried)
      throw new Refusal(
        'lab.try_first',
        'test this strategy on the open part of the period first, with the same money and costs. The held-back part opens only once',
      );
    const days = await tx`
      INSERT INTO seen_days (account_id, coin, day, how, idea_id)
      SELECT ${accountId}, ${idea.coin}, d::date, 'final', ${ideaId}
        FROM generate_series(${idea.test_to}::date, ${idea.held_to}::date - 1, interval '1 day') AS d
      ON CONFLICT DO NOTHING RETURNING day`;
    const wanted = (Date.parse(idea.held_to) - Date.parse(idea.test_to)) / 86_400_000;
    if (days.length !== wanted)
      throw new Refusal(
        'lab.held_back_used',
        `you have seen some of these days of ${idea.coin} in another idea, so they can no longer show anything`,
      );
  }

  // ---- working them out ----

  /**
   * Takes up whatever waits, also tests a dead process left behind. One bad test never holds up another, and the account with the fewest
   * tests in work goes first.
   */
  async look(): Promise<void> {
    while (!this.stopped && this.taken < AT_ONCE) {
      // Before asking: two looks at the same time must not both get the last place.
      this.taken += 1;
      const next = await this.nextWaiting().catch((error: unknown) => {
        this.taken -= 1;
        throw error;
      });
      if (next === undefined) {
        this.taken -= 1;
        return;
      }
      void this.work(next.id, next.attempts).finally(() => {
        this.taken -= 1;
        for (const wake of this.waiting.get(next.id) ?? []) wake();
        this.waiting.delete(next.id);
        void this.look().catch((error: unknown) => this.log('looking for tests failed', messageOf(error)));
      });
    }
  }

  private async nextWaiting(): Promise<{ id: string; attempts: number } | undefined> {
    const fresh = this.sql`now() - make_interval(secs => ${LEFT_ALONE_SECONDS})`;
    const [next] = await this.sql<{ id: string; attempts: number }[]>`
      UPDATE tests SET worked_on_at = now(), attempts = attempts + 1
       WHERE id = (SELECT t.id FROM tests t
                    WHERE t.state = 'running' AND (t.worked_on_at IS NULL OR t.worked_on_at < ${fresh})
                    ORDER BY (SELECT count(*) FROM tests w WHERE w.account_id = t.account_id AND w.state = 'running' AND w.worked_on_at >= ${fresh}), t.attempts, t.started_at
                    LIMIT 1 FOR UPDATE OF t SKIP LOCKED)
      RETURNING id, attempts`;
    return next;
  }

  private async work(id: string, attempts: number): Promise<void> {
    const beat = setInterval(
      () => void this.sql`UPDATE tests SET worked_on_at = now() WHERE id = ${id} AND state = 'running'`.catch(() => undefined),
      5_000,
    );
    try {
      if (attempts > MOST_ATTEMPTS) throw new Error(`it was started ${MOST_ATTEMPTS} times and never came to an end`);
      const worked = await this.workOut(id);
      stopPoint('test-worked-out');
      await this.store(id, worked);
    } catch (error) {
      const refusal = refusalFrom(error);
      // Our own trouble is tried again; what is wrong with the strategy is said.
      if (refusal?.code === 'lab.database_down') return this.log('a test was interrupted by the database', { id });
      const kept = await this.failed(id, refusal).catch((e: unknown) =>
        this.log('a failed test could not be stored; it is taken up again', messageOf(e)),
      );
      // One whose idea was deleted meanwhile is no fault.
      if (refusal === null && kept !== false) this.log('a test broke', { id, error: error instanceof Error ? error.stack : String(error) });
    } finally {
      clearInterval(beat);
    }
  }

  /** Whether it was still there. When it broke on our side, a final check has shown nothing, so its days are closed again. */
  private failed(id: string, refusal: Refusal | null): Promise<boolean> {
    const code = refusal?.code ?? OURS;
    const detail = refusal?.detail ?? 'something broke on our side. This does not count as a try. Test it again';
    return this.sql.begin(async (tx) => {
      const [was] = await tx<{ kind: string; idea_id: string }[]>`
        UPDATE tests SET state = 'failed', failure_code = ${code}, failure_detail = ${detail}, finished_at = now()
         WHERE id = ${id} AND state = 'running' RETURNING kind, idea_id`;
      if (was?.kind === 'final' && code === OURS) await tx`DELETE FROM seen_days WHERE idea_id = ${was.idea_id} AND how = 'final'`;
      return was !== undefined;
    });
  }

  private async workOut(id: string): Promise<WorkedOut> {
    const [row] = await this.sql.unsafe<(TestRow & { strategy: Strategy; test_set: string; held_set: string | null })[]>(
      `SELECT ${COLUMNS}, s.strategy, i.test_set, i.held_set FROM tests t JOIN strategies s ON s.id = t.strategy_id JOIN ideas i ON i.id = t.idea_id WHERE t.id = $1`,
      [id],
    );
    if (!row) throw new Error('the test is gone');
    const test = await loadCandleSet(this.sql, row.test_set);
    // A try never even loads the held-back candles.
    const held = row.kind === 'final' ? await loadCandleSet(this.sql, need(row.held_set)) : null;
    return workOut({
      kind: row.kind,
      strategy: row.strategy,
      bars: held === null ? candlesOf(test) : [...candlesOf(test), ...candlesOf(held)],
      tradeFrom: held === null ? 0 : test.rows.length,
      spanMs: test.spanMs,
      funding: held === null ? fundingOf(test) : fundingOf(test, held),
      sizeDecimals: test.sizeDecimals,
      money: parseAmount(row.money),
      costs: costsOf(row),
    });
  }

  /** The result and its trades in one transaction, and only once: a second worker finds the row no longer running. */
  private async store(id: string, w: WorkedOut): Promise<void> {
    const { sql } = this;
    await sql.begin(async (tx) => {
      const done = await tx`
        UPDATE tests SET state = 'done', net = ${w.report.net}, report = ${jsonb(tx, w.report)}, facts = ${jsonb(tx, w.facts)}, skipped = ${jsonb(tx, w.skipped)},
               skipped_count = ${w.skippedCount}, curve = ${jsonb(tx, w.curve)}, equity = ${jsonb(tx, w.equity)}, loss = ${jsonb(tx, w.loss)}, sharpe = ${w.facts.shape?.sharpe ?? null}, finished_at = now()
         WHERE id = ${id} AND state = 'running' RETURNING id`;
      if (done.length === 0) return;
      const rows = w.trades.map((t) => ({
        test_id: id,
        n: t.n,
        side: t.side,
        size: t.size,
        decided_at: t.decidedAt,
        opened_at: t.openedAt,
        open_price: t.openPrice,
        closed_at: t.closedAt,
        close_price: t.closePrice,
        exit: t.exit,
        fees: t.fees,
        funding: t.funding,
        net: t.net,
      }));
      for (let i = 0; i < rows.length; i += 1_000) await tx`INSERT INTO test_trades ${tx(rows.slice(i, i + 1_000))}`;
    });
  }

  private async finished(id: string, ms: number): Promise<void> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const [row] = await this.sql<{ state: string }[]>`SELECT state FROM tests WHERE id = ${id}`;
      if (row?.state !== 'running') return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(1_000, Math.max(0, until - Date.now())));
        const wake = (): void => {
          clearTimeout(timer);
          resolve();
        };
        this.waiting.set(id, (this.waiting.get(id) ?? new Set()).add(wake));
      });
    }
  }

  stop(): void {
    this.stopped = true;
  }

  // ---- reading ----

  async read(accountId: string, id: string): Promise<TestReply> {
    if (!isId(id)) throw notFound('test');
    const [row] = await this.sql.unsafe<(TestRow & { strategy: Strategy; from: string; to: string; set_id: string })[]>(
      `SELECT ${COLUMNS}, s.strategy,
              (CASE WHEN t.kind = 'try' THEN i.test_from ELSE i.test_to END)::text AS from,
              (CASE WHEN t.kind = 'try' THEN i.test_to ELSE i.held_to END)::text AS to,
              CASE WHEN t.kind = 'try' THEN i.test_set ELSE i.held_set END AS set_id
         FROM tests t JOIN strategies s ON s.id = t.strategy_id JOIN ideas i ON i.id = t.idea_id WHERE t.id = $1 AND t.account_id = $2`,
      [id, accountId],
    );
    if (!row) throw notFound('test');
    const trades = await this.sql<
      (Omit<Trade, 'decidedAt' | 'openedAt' | 'closedAt'> & { decidedAt: Date; openedAt: Date; closedAt: Date })[]
    >`
      SELECT n, side, trim_scale(size)::text AS size, decided_at AS "decidedAt", opened_at AS "openedAt", trim_scale(open_price)::text AS "openPrice",
             closed_at AS "closedAt", trim_scale(close_price)::text AS "closePrice", exit, trim_scale(fees)::text AS fees, trim_scale(funding)::text AS funding, trim_scale(net)::text AS net
        FROM test_trades WHERE test_id = ${id} ORDER BY n`;
    const tries = await triesOn(this.sql, accountId, row.coin);
    const noUnseen = await noUnseenOf(this.sql, accountId, row.idea_id);
    return {
      testId: row.id,
      ideaId: row.idea_id,
      strategyId: row.strategy_id,
      kind: row.kind,
      repeated: false,
      state: row.state,
      failure: row.failure_code === null ? null : { code: row.failure_code, detail: row.failure_detail ?? '' },
      tryNumber: row.try_number,
      from: `${row.from}T00:00:00.000Z`,
      to: `${row.to}T00:00:00.000Z`,
      data: await sourceById(this.sql, row.set_id),
      costs: {
        venueFeeBps: row.venue_fee_bps,
        appFeeBps: row.app_fee_bps,
        appFeeLabel: row.app_fee_label,
        spreadBps: row.spread_bps,
        slippageBps: row.slippage_bps,
        delayMs: row.delay_ms,
        funding: "the venue's own hourly rates",
      },
      money: row.report,
      trust: row.facts === null ? null : judge(row.facts, tries, noUnseen),
      loss: row.loss,
      skipped: row.skipped ?? [],
      skippedCount: row.skipped_count ?? row.skipped?.length ?? 0,
      trades: trades.map((t) => ({
        ...t,
        decidedAt: t.decidedAt.toISOString(),
        openedAt: t.openedAt.toISOString(),
        closedAt: t.closedAt.toISOString(),
      })),
      curve: row.curve ?? [],
      notAPromise: NOT_A_PROMISE,
    };
  }

  async list(accountId: string, ideaId: string): Promise<TestsReply['tests']> {
    const idea = await ideaRow(this.sql, accountId, ideaId);
    const tries = await triesOn(this.sql, accountId, idea.coin);
    const noUnseen = await noUnseenOf(this.sql, accountId, ideaId);
    const rows = await this.sql.unsafe<(TestRow & { strategy: Strategy })[]>(
      `SELECT ${COLUMNS}, s.strategy FROM tests t JOIN strategies s ON s.id = t.strategy_id WHERE t.idea_id = $1 ORDER BY t.started_at DESC LIMIT 500`,
      [ideaId],
    );
    return rows.map((r) => ({
      testId: r.id,
      strategyId: r.strategy_id,
      strategyName: r.strategy.name,
      kind: r.kind,
      state: r.state,
      tryNumber: r.try_number,
      startedAt: r.started_at.toISOString(),
      netPercent: r.report?.netPercent ?? null,
      trades: r.report?.trades ?? null,
      verdict: r.facts === null ? null : judge(r.facts, tries, noUnseen).verdict,
    }));
  }
}
