import { PositionService } from '../controls/test-admission.js';
/**
 * Position open/close against real trade schema + MemoryLedger.
 * H8a PG-hard: never skip-green when Postgres is down.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryLedger,
  formatAmount,
  parseAmount as amt,
  positionCollateralAccount,
  recipes,
  futuresLossSink,
  InsufficientFundsError,
  stampPostAttempts,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { MemoryEventBus } from '@intafaced/events';
import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { CLEARING_POT_SHORT, listPayoutsForUser, payOrOweProfit, pendingPayoutTotals, runPayoutTick } from './futures-payouts.js';
import { tradeLedgerOver } from '../trade-ledger.js';

/**
 * A PER-RUN DATABASE, created and dropped by this suite.
 *
 * trade's SQL is schema-qualified (`trade.…`) on purpose — §2 keeps a service
 * physically unable to reach outside its own schema. That is exactly why
 * `createTestDb`'s generated schema (`test_trade_4711_1`) cannot host it, and
 * why this suite used to share the one real `trade` schema in `intafaced_test`
 * with every other worktree on the machine — truncating their rows mid-test.
 *
 * `createTestDatabase` moves the isolation boundary from the schema to the
 * DATABASE and creates the schema under its real name inside it. Every
 * statement below, and every migration, is unchanged.
 *
 * The URL is the ADMIN one (`TEST_DATABASE_URL`), not `TEST_DATABASE_URL_TRADE`: creating a
 * database needs CREATEDB, which the per-service roles deliberately lack. It
 * must still name a `*_test` database — `assertTestDatabase` refuses anything
 * else, and asks the server rather than trusting the string.
 */
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-trade position-service is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';

/** A trader who is not asserted on anywhere: the loser whose realised loss fills the clearing pot. */
const POT_LOSER = '99999999-9999-4999-8999-999999999999';

/**
 * Fund the clearing pot (`futuresLossSink`, the account losers pay into and
 * winners are paid from) the way it fills in production: a loser's deposit,
 * margin lock and realised loss.
 */
async function fundClearingPot(
  ledger: Pick<MemoryLedgerBook, 'post'>,
  input: { loserUserId: string; assetId: string; amount: bigint; seedId: string },
): Promise<void> {
  const positionId = `loser-${input.seedId}`;
  const { loserUserId: userId, assetId, amount } = input;
  await ledger.post(recipes.deposit({ userId, assetId, amount, rail: 'test', railRef: `clearing-pot-${input.seedId}` }));
  await ledger.post(recipes.futuresMarginLock({ positionId, userId, assetId, amount }));
  await ledger.post(
    recipes.futuresRealizeLoss({
      positionId,
      userId,
      assetId,
      fromMargin: amount,
      fromInsurance: 0n,
      lossId: `clearing-pot-${input.seedId}`,
    }),
  );
}

describe('svc-trade position-service (H8a PG-hard)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let positions: PositionService;
  let marks: ReturnType<typeof memoryMarkBook>;

  /**
   * THE MARK FEED THE CALLER CANNOT REACH.
   *
   * Every price in this suite is set here, on the feed, and never passed to
   * `open()` or `close()` — because after
   * `docs/adr/2026-08-05-futures-risk-and-mark-law.md` neither method takes one.
   * A test that wants a different exit price moves the FEED, which is exactly
   * the distinction the ADR draws.
   */
  const NOW = new Date('2026-08-06T12:00:00.000Z');
  const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  function feed(price: string, quality: 'index' | 'mid' | 'last' = 'mid', at: Date = NOW) {
    marks.set({ marketId: MARKET, price, quality, asOfMs: at.getTime() });
  }

  /** The pot realised profit is paid from — named, never defaulted. */
  const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));

  function build() {
    return new PositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
  }

  /**
   * Fund the clearing pot (the account losers pay into and winners are paid
   * from) the way it fills: a loser's deposit, margin lock and realised loss.
   */
  async function fundProfitSource(amount: string) {
    const seedId = `pot-seed-${randomUUID()}`;
    await fundClearingPot(ledger, { loserUserId: POT_LOSER, assetId: 'USDT', amount: amt(amount), seedId: seedId });
  }

  const profitPot = () => futuresLossSink('USDT');

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets, trade.futures_payouts RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-trade');
    marks = memoryMarkBook();
    positions = build();
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        'BTC/USDT-PERP',
        'BTC',
        'USDT',
        'futures',
        '0.01',
        '0.0001',
        '0.0001',
        '1',
        10,
        20,
        'active',
        'BTC perpetual',
        now()
      )
    `;
    await ledger.post(
      recipes.deposit({
        userId: ALICE,
        assetId: 'USDT',
        amount: amt('100000'),
        rail: 'test',
        railRef: `fund-${Math.random()}`,
      }),
    );
  });

  /**
   * 30s, not vitest's default 10s. Dropping a DATABASE is heavier than closing a
   * pool, and when several suite files tear down at the same moment Postgres
   * serialises the drops. The work still finishes well inside this; the default
   * was sized for `sql.end()`, which is all this hook used to do.
   */

  // ── D-S-01: a price that moves money is never supplied by the party it pays ──

  // ── D-S-07: a missing mark is not a zero mark ────────────────────────────────

  // ── The payout bound ─────────────────────────────────────────────────────────

  /**
   * Two winners race for one pot under their own position locks: the bound
   * read passes for both, and the ledger refuses the second. That refusal
   * becomes an owed profit, never an error after the close's margin moved.
   */
  it('turns a ledger insufficient-funds answer on the profit leg into an owed profit', async () => {
    feed('50000');
    await fundProfitSource('1000');
    const racing = new Proxy(ledger, {
      get(target, prop, receiver) {
        if (prop === 'post') {
          return async (req: Parameters<MemoryLedgerBook['post']>[0]) => {
            if (req.reason === 'futures.profit.realized') {
              // One attempt, refused: the ledger proves nothing booked.
              const err = new InsufficientFundsError(formatAccountRef(profitPot()), 'USDT', '1000', '0');
              stampPostAttempts(err, 1);
              throw err;
            }
            return target.post(req);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const service = new PositionService(sql, tradeLedgerOver(racing), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
    const pos = await service.open({
      clientOpenId: 't-open-position-service.test-14c',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    feed('51000');
    expect((await service.close(ALICE, pos.id!)).status).toBe('closed');
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('1000');
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('0');
    expect((await listPayoutsForUser(sql, ALICE))[0]).toMatchObject({ state: 'pending', refusalCode: CLEARING_POT_SHORT });

    // The real ledger pays it on the next tick.
    expect((await runPayoutTick({ sql, ledger: tradeLedgerOver(ledger) })).paid).toHaveLength(1);
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('0');
  });

  /**
   * The profit's first attempt booked and its reply was lost; the client's retry is refused for funds. That refusal
   * proves nothing: the profit is never recorded as owed while it was paid, and the payout tick never counts it short.
   */
  it('a retried profit refused after its earlier attempt booked: never owed, and a later try finds it paid', async () => {
    feed('50000');
    const pos = await positions.open({
      clientOpenId: 't-open-payout-retried',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    await fundProfitSource('500');
    let lostReply = true;
    const retrying = new Proxy(ledger, {
      get(target, prop, receiver) {
        if (prop === 'post') {
          return async (req: Parameters<MemoryLedgerBook['post']>[0]) => {
            const tx = await target.post(req);
            if (!(lostReply && req.reason === 'futures.profit.realized')) return tx;
            lostReply = false;
            const err = new InsufficientFundsError(formatAccountRef(profitPot()), 'USDT', '500', '0');
            stampPostAttempts(err, 2);
            throw err;
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const owe = (l: MemoryLedgerBook) =>
      payOrOweProfit({
        tx: sql,
        ledger: tradeLedgerOver(l),
        profitId: `retried:${pos.id!}`,
        positionId: pos.id!,
        userId: ALICE,
        assetId: 'USDT',
        amount: amt('500'),
      });
    await expect(owe(retrying)).rejects.toMatchObject({ code: 'ledger.insufficient_funds' });
    expect(await listPayoutsForUser(sql, ALICE)).toMatchObject([{ state: 'pending' }]);

    // The payout tick meets the same lost reply: it reports the row errored, never short, and the next tick pays it once.
    lostReply = true;
    const tick = await runPayoutTick({ sql, ledger: tradeLedgerOver(retrying) });
    expect(tick.stillPending).toEqual([]);
    expect(tick.errored).toHaveLength(1);
    expect(await runPayoutTick({ sql, ledger: tradeLedgerOver(ledger) })).toMatchObject({ paid: [`retried:${pos.id!}`] });
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('0');
    expect(ledger.journal().filter((tx) => tx.reason === 'futures.profit.realized')).toHaveLength(1);
    expect(await pendingPayoutTotals(sql)).toEqual([]);
  });

  // ── Futures with no profit source named: the FEATURE is off, not the service ──

  /**
   * `index.ts` used to call `profitSourceFromConfig` at module scope, which
   * throws on an empty value — and `.env.example` ships the variable commented
   * out while compose passes `${TRADE_FUTURES_PROFIT_SOURCE:-}`. So a clean
   * clone crash-looped svc-trade: spot orders, ticker, orderbook, balances,
   * fees, positions and the websocket feeds, all down over a futures payout pot.
   *
   * The blast radius now matches the scope of the decision. These three tests
   * are what "futures is disabled" means, stated in balances.
   */

  // ── D-S-07: the deviation breaker, armed ────────────────────────────────────

  // ── D-S-07: the mid is not size-blind ────────────────────────────────────────

  /** A service priced off the MATCHING BOOK — the production depth mark path. */

  // ── D-S-07: the breaker on the LIQUIDATION path, against the real schema ─────

  /**
   * The tick wired the way `futures-jobs.ts` wires it — the SQL loader, the SQL
   * closer and `sqlAcceptedMarkStore` reading the same `trade.positions` row
   * `open()` wrote. That wiring is the fix: `previousMarkFor` was optional,
   * this call site never passed it, and so `acceptableForLiquidation` received
   * `null` for every position on every tick and the breaker never fired once.
   */

  /**
   * entry 100, size 10, leverage 10 → margin 100, maintenance 50 (named 5000 bps
   * fixture on the tick; omitted MM no longer invents 50%).
   * At mark 95 equity is exactly 50, below the tick policy's maintenance (600 bps), so the
   * ladder partially liquidates: it closes the minimum that restores maintenance margin
   * (DIRECTION-2026-07-31 §1; ADR 2026-08-05 futures-risk-and-mark-law; ladder #1136).
   */

  // ── Exit-when-dark: liq + funding skip `closing` through public loaders ─────
});
