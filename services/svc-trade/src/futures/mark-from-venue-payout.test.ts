import { PositionService } from '../controls/test-admission.js';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import {
  MemoryLedger,
  formatAmount,
  parseAmount as amt,
  positionCollateralAccount,
  recipes,
  userAvailable,
  futuresLossSink,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { MemoryEventBus } from '@intafaced/events';
import type { VenueBookSnapshot } from '@intafaced/venue-contracts';

import { markSourceFromDepth } from './mark-from-depth.js';
import { markSourceFromVenuePublicBook, markSourcePrefer } from './mark-from-venue.js';
import type { EngineDepth } from '../spot/matching-client.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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
      `H8a: svc-trade mark-from-venue-payout is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';

const NOW = new Date('2026-08-06T12:00:00.000Z');
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));
const profitPot = () => futuresLossSink('USDT');

const DUST = '0.000000000000000001';

const POT_LOSER = '99999999-9999-4999-8999-999999999999';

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

describe('D-S-07: the venue mid is not size-blind', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let bus: MemoryEventBus;

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  async function fundProfitSource(amount: string) {
    const seedId = `pot-seed-${randomUUID()}`;
    await fundClearingPot(ledger, { loserUserId: POT_LOSER, assetId: 'USDT', amount: amt(amount), seedId: seedId });
  }

  function venueSnap(bids: [string, string][], asks: [string, string][]): VenueBookSnapshot {
    const level = ([p, q]: [string, string]) => [amt(p), amt(q)] as const;
    return {
      venueId: 'binance-spot',
      symbol: 'BTC/USDT',
      bids: bids.map(level),
      asks: asks.map(level),
      sequence: 1,
      sequenced: true,
      observedAt: NOW,
    };
  }

  function onVenue(readBook: () => Promise<VenueBookSnapshot>) {
    return new PositionService(sql, tradeLedgerOver(ledger), {
      marks: markSourceFromVenuePublicBook({
        adapter: { snapshotBook: async () => readBook() },
        resolveSymbol: () => 'BTC/USDT',
      }),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
  }

  /**
   * Run an operation and report `'paid'` or the refusal code, WITHOUT asserting
   * on it.
   *
   * So that the BALANCE lines are the ones that go red. `expect(...).rejects`
   * throws the moment a defect lets a payout through, and the money assertions
   * after it never run — which would leave this suite proving that an exception
   * is missing rather than that 2,000 USDT is still in the pot. The refusal
   * code is checked too, last, as a detail of the vocabulary.
   */
  async function settle(op: () => Promise<unknown>): Promise<string> {
    try {
      const result = await op();
      if (result && typeof result === 'object' && (result as { status?: string }).status === 'closing') {
        return (result as { closingReason?: string | null }).closingReason ?? 'closing';
      }
      return 'paid';
    } catch (err) {
      return (err as { code?: string })?.code ?? String(err);
    }
  }

  beforeEach(async () => {
    if (!db || !sql) throw new Error('H8a: svc-trade mark-from-venue-payout PG was not opened');
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-trade');
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures',
        '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now()
      )
    `;
    await ledger.post(
      recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: `fund-${randomUUID()}` }),
    );
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('refuses to pay on a venue mid minted from two dust orders, and the 2,000 stays in the pot', async () => {
    await fundProfitSource('10000');
    let book = venueSnap([['1999', '10']], [['2001', '10']]);
    const svc = onVenue(async () => book);

    const pos = await svc.open({
      clientOpenId: 't-open-mark-from-venue-payout.test-1',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('10'),
      leverage: amt('1'),
    });
    expect(pos.entryPrice).toBe('2000');
    const userAfterOpen = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;

    book = venueSnap([['2199', DUST]], [['2201', DUST]]);
    const outcome = await settle(() => svc.close(ALICE, pos.id!));

    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('10000');
    expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(userAfterOpen);
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('20000');
    expect(await svc.listOpen(ALICE)).toHaveLength(1);
    expect((await svc.listOpen(ALICE))[0]!.status).toBe('closing');
    expect(outcome).toBe('trade.mark_missing');
  });

  it('the same two venue prices with real size behind them do pay out', async () => {
    await fundProfitSource('10000');
    let book = venueSnap([['1999', '10']], [['2001', '10']]);
    const svc = onVenue(async () => book);
    const pos = await svc.open({
      clientOpenId: 't-open-mark-from-venue-payout.test-2',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('10'),
      leverage: amt('1'),
    });

    book = venueSnap([['2199', '10']], [['2201', '10']]);
    const outcome = await settle(() => svc.close(ALICE, pos.id!));

    expect(formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount)).toBe('102000');
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('8000');
    expect(outcome).toBe('paid');
    expect(await svc.listOpen(ALICE)).toEqual([]);
  });

  it('refuses to OPEN on a dust venue book, and locks nothing', async () => {
    const svc = onVenue(async () => venueSnap([['1999', DUST]], [['2001', DUST]]));
    const before = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;

    const outcome = await settle(() =>
      svc.open({
        clientOpenId: 't-open-mark-from-venue-payout.test-3',
        userId: ALICE,
        symbol: 'BTC/USDT-PERP',
        side: 'long',
        size: amt('10'),
        leverage: amt('1'),
      }),
    );

    expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(before);
    expect(await svc.listOpen(ALICE)).toEqual([]);
    expect(outcome).toBe('trade.mark_missing');
  });

  it('a refused venue mid falls through to the matching book, which pays honestly', async () => {
    await fundProfitSource('10000');
    let depth: EngineDepth = { bids: [['1999', '10']], asks: [['2001', '10']], sequence: 1 };
    let venue = venueSnap([['1999', '10']], [['2001', '10']]);
    const svc = new PositionService(sql, tradeLedgerOver(ledger), {
      marks: markSourcePrefer(
        markSourceFromVenuePublicBook({
          adapter: { snapshotBook: async () => venue },
          resolveSymbol: () => 'BTC/USDT',
        }),
        markSourceFromDepth(async () => ({ ...depth, observedAt: NOW })),
      ),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });

    const pos = await svc.open({
      clientOpenId: 't-open-mark-from-venue-payout.test-4',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('10'),
      leverage: amt('1'),
    });
    expect(pos.entryPrice).toBe('2000');

    venue = venueSnap([['9999', DUST]], [['10001', DUST]]);
    depth = { bids: [['2199', '10']], asks: [['2201', '10']], sequence: 2 };
    const outcome = await settle(() => svc.close(ALICE, pos.id!));

    expect(formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount)).toBe('102000');
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('8000');
    expect(outcome).toBe('paid');
  });
});
