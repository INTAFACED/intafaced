import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { layeredTradeService } from '../controls/test-admission.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { withComboPlace } from './combo-place.js';
import { withOptionPlace } from './option-place.js';
import { carryPlacementBody } from './placement-extras.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from './testing.js';
import type { PlaceOrderInput } from './trade-service.js';
import type { Market } from './types.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const alice = principalFor(ALICE, ['trade:read', 'trade:write']);
const Service = layeredTradeService(withOptionPlace, withComboPlace);

const EXPIRY = '2030-01-01T00:00:00.000Z';
const TERMS = { strike: '100', expiry: EXPIRY };
const LEGS = [
  { name: 'near', ratio: '1', ...TERMS },
  { name: 'far', ratio: '-1', ...TERMS },
];

// The engine runs neither kind. An order that reaches it is refused only after its hold is booked, and nothing gives that
// hold back, so the trade service has to say no first.
describe('an order kind the engine does not run is refused before any money is held (PG-hard)', () => {
  let stop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let trade: InstanceType<typeof Service>;
  let matching: StubMatching;
  let ledger: MemoryLedger;
  let btc: Market;

  const plain = (): PlaceOrderInput => ({
    marketId: btc.id,
    side: 'buy',
    type: 'limit',
    qty: amt('1'),
    price: amt('50'),
    clientOrderId: 'kind-1',
  });
  const holds = () => ledger.journal().filter((tx) => tx.reason === 'order.hold').length;

  beforeAll(async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) {
      const container = await testPostgres('postgres:16-alpine').withDatabase('intafaced_unsupported_kind_test').start();
      url = container.getConnectionUri();
      stop = async () => void (await container.stop());
    }
    db = await createTestDatabase({ service: 'trade', url, migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 30_000);

  beforeEach(async () => {
    await db.sql`TRUNCATE trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    matching = new StubMatching();
    trade = new Service(db.sql, tradeLedgerOver(ledger), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 200,
    });
    btc = await trade.listMarket({
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.0001'),
      minQty: amt('0.0001'),
      maxQty: amt('1000'),
      minNotional: amt('1'),
      makerBps: 10,
      takerBps: 20,
    });
    await ledger.post(recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('1000'), rail: 'test', railRef: 'kind' }));
  });

  it.each([
    ['an option', TERMS, 'trade.option_unsupported'],
    ['an option by its type', { type: 'option', ...TERMS }, 'trade.option_unsupported'],
    ['an exercise', { exercise: true, ...TERMS }, 'trade.option_unsupported'],
    ['an assignment', { assign: true, ...TERMS }, 'trade.option_unsupported'],
    ['a cover', { cover: true, ...TERMS }, 'trade.option_unsupported'],
    ['an option cancel', { cancel: true, ...TERMS }, 'trade.option_unsupported'],
    ['a combination', { combo: true, legs: LEGS }, 'trade.combo_unsupported'],
    ['a combination named only by its legs', { legs: LEGS }, 'trade.combo_unsupported'],
  ])('%s holds nothing, leaves no order and never reaches the engine', async (_name, body, code) => {
    await expect(trade.placeOrder(alice, carryPlacementBody(plain(), body))).rejects.toMatchObject({ code });
    expect(holds()).toBe(0);
    expect(await db.sql`SELECT id FROM trade.orders`).toHaveLength(0);
    expect(matching.submitted).toHaveLength(0);
  });

  it('a plain order beside them still holds its money and reaches the engine', async () => {
    await trade.placeOrder(alice, carryPlacementBody(plain(), { clientOrderId: 'kind-1' }));
    expect(holds()).toBe(1);
    expect(matching.submitted).toHaveLength(1);
  });
});
