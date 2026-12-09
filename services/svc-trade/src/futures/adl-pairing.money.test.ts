/**
 * ADL pairs both sides at the bankruptcy price (docs/adr/2026-10-20-futures-matched-traders.md section 6).
 *
 * Postgres-hard: every assertion is on ledger balances and position rows, never on a mock's call log.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryLedger,
  formatAmount,
  futuresLossSink,
  InsufficientFundsError,
  parseAmount as amt,
  positionCollateralAccount,
  recipes,
  stampPostAttempts,
  userAvailable,
  type Amount,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { ADL_DISCLOSURE_VERSION, memoryAdlDisclosureStore, type AdlDisclosureStore } from './adl-disclosure.js';
import { memoryAdlDisclosureEventStore } from './adl-last-resort.js';
import { TEST_ADL_RANKING, sqlAdlCandidates, sqlAdlPairReducer } from './adl-pairing.js';
import { parkUnderfundedWithAdl } from './liquidation-adl-gate.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_adl_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AT = new Date('2026-10-20T12:00:00.000Z');

describe('ADL pairs at the bankruptcy price (PG-hard)', () => {
  let stop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let acks: AdlDisclosureStore;
  let eventSeq = 0;

  beforeAll(async () => {
    const admin = await openAdmin();
    stop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 30_000);

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.markets, trade.futures_payouts, trade.futures_adl_pairs RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    acks = memoryAdlDisclosureStore();
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (${MARKET}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now())
    `;
  });

  /** A position with its margin really locked in the ledger. */
  async function position(userId: string, side: 'long' | 'short', size: string, entry: string, margin: string): Promise<string> {
    const id = randomUUID();
    await ledger.post(recipes.deposit({ userId, assetId: 'USDT', amount: amt(margin), rail: 'test', railRef: `fund-${id}` }));
    await ledger.post(recipes.futuresMarginLock({ positionId: id, userId, assetId: 'USDT', amount: amt(margin) }));
    await sql`
      INSERT INTO trade.positions (id, user_id, market_id, side, status, size, entry_price, margin_initial, margin_current, margin_asset)
      VALUES (${id}, ${userId}, ${MARKET}, ${side}, 'open', ${size}, ${entry}, ${margin}, ${margin}, 'USDT')
    `;
    return id;
  }

  const bal = async (ref: Parameters<MemoryLedgerBook['balance']>[0]) => formatAmount((await ledger.balance(ref)).amount);
  const pot = () => bal(futuresLossSink('USDT'));
  const row = async (id: string) =>
    (
      await sql<{ status: string; size: string; margin_current: string }[]>`
      SELECT status, size::text, margin_current::text FROM trade.positions WHERE id = ${id}`
    )[0]!;

  function adlDeps(
    over: { ledger?: Pick<MemoryLedgerBook, 'post' | 'balance' | 'getTxByKey'>; ranking?: typeof TEST_ADL_RANKING | null } = {},
  ) {
    const reducer = sqlAdlPairReducer(sql, tradeLedgerOver(over.ledger ?? ledger));
    return {
      reducer,
      deps: {
        policy: { maxReduceBps: 10_000 },
        ranking: over.ranking === undefined ? TEST_ADL_RANKING : over.ranking,
        candidates: sqlAdlCandidates(sql, TEST_ADL_RANKING),
        disclosureAcks: acks,
        events: memoryAdlDisclosureEventStore(),
        reducer,
        replayPlanned: reducer.replayPlanned,
        newEventId: () => `evt-${++eventSeq}`,
      },
    };
  }

  async function runAdl(bankruptId: string, size: Amount, deps: ReturnType<typeof adlDeps>['deps']) {
    return parkUnderfundedWithAdl({
      adl: deps,
      row: { positionId: bankruptId, userId: ALICE, marketId: MARKET, side: 'long', size },
      fromInsurance: amt('1'),
      insuranceReason: 'trade.insurance_underfunded',
      at: AT,
    });
  }

  /** The ledger, failing the first post of `reason` once. */
  function failOnce(reason: string): Pick<MemoryLedgerBook, 'post' | 'balance' | 'getTxByKey'> {
    let armed = true;
    return {
      balance: (ref) => ledger.balance(ref),
      getTxByKey: (key) => ledger.getTxByKey(key),
      post: async (req) => {
        if (req.reason === reason && armed) {
          armed = false;
          throw new Error('ledger timeout');
        }
        return ledger.post(req);
      },
    };
  }

  /** Alice bankrupt against Bob, with the pair planned and only its loss leg posted. */
  async function plannedPair(failing: string = 'futures.margin.release'): Promise<{ alice: string; bob: string }> {
    const alice = await position(ALICE, 'long', '1', '50000', '5000');
    const bob = await position(BOB, 'short', '1', '50000', '5000');
    await acks.recordAck(BOB, ADL_DISCLOSURE_VERSION, AT);
    await expect(runAdl(alice, amt('1'), adlDeps({ ledger: failOnce(failing) }).deps)).rejects.toThrow('ledger timeout');
    const [planned] = await sql<{ state: string }[]>`SELECT state FROM trade.futures_adl_pairs`;
    expect(planned?.state).toBe('planned');
    return { alice, bob };
  }

  /** A funding leg landing on a position after its pair was planned: the collateral and the row both move. */
  async function charge(userId: string, positionId: string, amount: string, seq: number): Promise<void> {
    await ledger.post(recipes.futuresMarginRelease({ positionId, userId, assetId: 'USDT', amount: amt(amount), sequence: 900 + seq }));
    await sql`UPDATE trade.positions SET margin_current = margin_current - ${amount}::numeric WHERE id = ${positionId}`;
  }

  it('abandons a pair whose bankrupt was charged before the loss leg posted, then pairs again from the moved row', async () => {
    const { alice, bob } = await plannedPair('futures.loss.realized');
    await charge(ALICE, alice, '10', 1);

    // Every replay used to throw insufficient funds here and leave the pair planned for good.
    expect(await sqlAdlPairReducer(sql, tradeLedgerOver(ledger)).replayPlanned(alice)).toBe(true);
    const states = await sql<{ state: string }[]>`SELECT state FROM trade.futures_adl_pairs ORDER BY ordinal`;
    expect(states.map((r) => r.state)).toEqual(['abandoned']);
    expect(await pot()).toBe('0');
    expect((await row(alice)).status).toBe('open');
    expect((await row(bob)).status).toBe('open');

    // Nothing holds the positions now; the next tick pairs them at the new bankruptcy price.
    await runAdl(alice, amt('1'), adlDeps().deps);
    expect((await row(alice)).status).toBe('closed');
    expect((await row(bob)).status).toBe('closed');
    expect(await bal(positionCollateralAccount(ALICE, 'USDT', alice))).toBe('0');
    expect(await bal(positionCollateralAccount(BOB, 'USDT', bob))).toBe('0');
    // Alice's 4990 paid in; Bob's profit at 45010 is 4990, paid from it.
    expect(await pot()).toBe('0');
    expect(await bal(userAvailable(BOB, 'USDT'))).toBe('9990');
    expect(ledger.reconcile().ok).toBe(true);
  });

  it('releases what the candidate actually holds when it was charged after the loss leg posted', async () => {
    const { alice, bob } = await plannedPair('futures.margin.release');
    await charge(BOB, bob, '10', 2);

    expect(await sqlAdlPairReducer(sql, tradeLedgerOver(ledger)).replayPlanned(bob)).toBe(true);
    expect((await row(alice)).status).toBe('closed');
    expect((await row(bob)).status).toBe('closed');
    expect(await bal(positionCollateralAccount(BOB, 'USDT', bob))).toBe('0');
    // 10 went out as the charge, 4990 came back as the release, 5000 as profit.
    expect(await bal(userAvailable(BOB, 'USDT'))).toBe('10000');
    expect(await pot()).toBe('0');
    const [pair] = await sql<{ state: string; released: string }[]>`
      SELECT state, candidate_margin_released::text AS released FROM trade.futures_adl_pairs`;
    expect(pair).toMatchObject({ state: 'applied', released: '4990.000000000000000000' });
    expect(ledger.reconcile().ok).toBe(true);
  });

  it('reads the posted release from the ledger when the run that adjusted it rolled back after posting', async () => {
    const { alice, bob } = await plannedPair('futures.margin.release');
    await charge(BOB, bob, '10', 3);

    // This run posts the adjusted 4990 release, then the profit leg times out and its row writes roll back.
    await expect(sqlAdlPairReducer(sql, tradeLedgerOver(failOnce('futures.profit.realized'))).replayPlanned(bob)).rejects.toThrow(
      'ledger timeout',
    );
    const [mid] = await sql<{ state: string; released: string }[]>`
      SELECT state, candidate_margin_released::text AS released FROM trade.futures_adl_pairs`;
    expect(mid).toMatchObject({ state: 'planned', released: '5000.000000000000000000' });

    // The replay takes 4990 from the posted release, not the stale column, and applies.
    expect(await sqlAdlPairReducer(sql, tradeLedgerOver(ledger)).replayPlanned(bob)).toBe(true);
    expect((await row(alice)).status).toBe('closed');
    expect((await row(bob)).status).toBe('closed');
    expect(await bal(userAvailable(BOB, 'USDT'))).toBe('10000');
    const [pair] = await sql<{ state: string; released: string }[]>`
      SELECT state, candidate_margin_released::text AS released FROM trade.futures_adl_pairs`;
    expect(pair).toMatchObject({ state: 'applied', released: '4990.000000000000000000' });
    expect(ledger.reconcile().ok).toBe(true);
  });

  it('goes ahead, not abandoned, when an earlier loss post lands while this run is refused for funds', async () => {
    const { alice, bob } = await plannedPair('futures.loss.realized');
    const lossKey = `futures.loss:${(await sql<{ pair_id: string }[]>`SELECT pair_id FROM trade.futures_adl_pairs`)[0]!.pair_id}:loss`;
    let firstLook = true;
    let landed = false;
    const racing: Pick<MemoryLedgerBook, 'post' | 'balance' | 'getTxByKey'> = {
      balance: (ref) => ledger.balance(ref),
      getTxByKey: async (key) => {
        if (key === lossKey && firstLook) {
          firstLook = false;
          return null;
        }
        return ledger.getTxByKey(key);
      },
      post: async (req) => {
        if (req.idempotencyKey === lossKey && !landed) {
          // The earlier attempt lands between this run's key check and its funds check.
          landed = true;
          await ledger.post(req);
          // This run's own single attempt, refused: the key was posted by an earlier run, which the key re-read finds.
          const err = new InsufficientFundsError('position', 'USDT', '5000', '0');
          stampPostAttempts(err, 1);
          throw err;
        }
        return ledger.post(req);
      },
    };

    expect(await sqlAdlPairReducer(sql, tradeLedgerOver(racing)).replayPlanned(alice)).toBe(true);
    const states = await sql<{ state: string }[]>`SELECT state FROM trade.futures_adl_pairs`;
    expect(states.map((r) => r.state)).toEqual(['applied']);
    expect((await row(alice)).status).toBe('closed');
    expect((await row(bob)).status).toBe('closed');
    expect(await pot()).toBe('0');
    expect(await bal(userAvailable(BOB, 'USDT'))).toBe('10000');
    expect(ledger.reconcile().ok).toBe(true);
  });

  it('never abandons a pair when a retried loss post is refused while its earlier attempt is still in flight', async () => {
    const { alice, bob } = await plannedPair('futures.loss.realized');
    const lossKey = `futures.loss:${(await sql<{ pair_id: string }[]>`SELECT pair_id FROM trade.futures_adl_pairs`)[0]!.pair_id}:loss`;
    let inFlight: Parameters<MemoryLedgerBook['post']>[0] | null = null;
    // The loss's first attempt timed out on this side and has not landed; the client's retry is refused for funds.
    const retrying: Pick<MemoryLedgerBook, 'post' | 'balance' | 'getTxByKey'> = {
      balance: (ref) => ledger.balance(ref),
      getTxByKey: (key) => ledger.getTxByKey(key),
      post: async (req) => {
        if (req.idempotencyKey === lossKey && inFlight === null) {
          inFlight = req;
          const err = new InsufficientFundsError('position', 'USDT', '5000', '0');
          stampPostAttempts(err, 2);
          throw err;
        }
        return ledger.post(req);
      },
    };

    await expect(sqlAdlPairReducer(sql, tradeLedgerOver(retrying)).replayPlanned(alice)).rejects.toMatchObject({
      code: 'ledger.insufficient_funds',
    });
    expect((await sql<{ state: string }[]>`SELECT state FROM trade.futures_adl_pairs`).map((r) => r.state)).toEqual(['planned']);

    // The earlier attempt lands; the next replay finds it and applies the pair once.
    await ledger.post(inFlight!);
    expect(await sqlAdlPairReducer(sql, tradeLedgerOver(ledger)).replayPlanned(alice)).toBe(true);
    expect((await sql<{ state: string }[]>`SELECT state FROM trade.futures_adl_pairs`).map((r) => r.state)).toEqual(['applied']);
    expect((await row(alice)).status).toBe('closed');
    expect((await row(bob)).status).toBe('closed');
    expect(ledger.journal().filter((tx) => tx.idempotencyKey === lossKey)).toHaveLength(1);
    expect(ledger.reconcile().ok).toBe(true);
  });
});
