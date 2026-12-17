import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlSpotConditionalStore, type SpotConditional } from './spot-conditional-store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The spot conditional store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const USER = '11111111-1111-4111-8111-1111111111c8';
const OWNER = '0x00000000000000000000000000000000000000c8';
const a = parseAmount;
const row = (id: string, clientKey: string, over: Partial<SpotConditional> = {}): SpotConditional => ({
  id,
  userId: USER,
  venueId: 'test-venue-sim',
  owner: OWNER,
  clientKey,
  kind: 'oco',
  symbol: 'TESTC-USDC',
  side: 'sell',
  quantity: a('1'),
  triggerPrice: a('95'),
  limitPrice: null,
  takeProfitPrice: a('110'),
  entryPrice: null,
  entryTif: null,
  closePrice: null,
  exitQuantity: null,
  expireAt: null,
  agentAddress: '0x00000000000000000000000000000000000000a8',
  region: 'DE',
  status: 'placing',
  failure: null,
  cancelReason: null,
  firedAt: null,
  createdAt: new Date('2026-11-17T12:00:00Z'),
  ...over,
});

describe('SqlSpotConditionalStore on Postgres (trade.user_venue_spot_conditionals)', () => {
  let db: TestDatabase | undefined;
  let store: SqlSpotConditionalStore;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
    store = new SqlSpotConditionalStore(db.sql);
  });
  afterAll(async () => {
    await db?.drop();
  });

  it('a claim made on a stop’s old prices does not win once the person changed them', async () => {
    const r = await store.createOnce(
      row('aaaaaaaa-0000-4000-8000-0000000000c9', 'sl-claim', {
        kind: 'stop_limit',
        triggerPrice: a('95'),
        limitPrice: a('94'),
        takeProfitPrice: null,
        status: 'armed',
      }),
    );
    const judged = { whilePriced: { trigger: a('95'), limit: a('94') } };
    expect(await store.reprice(r.id, 'armed', a('90'), a('89'), new Date('2026-06-01T00:00:00.000Z'))).toBe(true);
    expect(await store.move(r.id, 'armed', 'firing', new Date('2026-06-01T00:00:00.000Z'), judged)).toBe(false);
    expect((await store.get(USER, r.id))!.status).toBe('armed');
    expect(
      await store.move(r.id, 'armed', 'firing', new Date('2026-06-01T00:00:00.000Z'), {
        whilePriced: { trigger: a('90'), limit: a('89') },
      }),
    ).toBe(true);
  });

  it('records a cancel asked while the exits are placing without ending the row; the placement then cannot open it', async () => {
    const r = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000d1', 'asked-1'));
    expect(await store.move(r.id, 'placing', 'placing', new Date('2026-06-01T00:00:00.000Z'), { cancelReason: 'cancelled' })).toBe(true);
    expect(await store.get(USER, r.id)).toMatchObject({ status: 'placing', cancelReason: 'cancelled' });
    expect(await store.move(r.id, 'placing', 'open', new Date('2026-06-01T00:00:00.000Z'), { unlessCancelAsked: true })).toBe(false);
    expect(await store.move(r.id, 'placing', 'cancelling', new Date('2026-06-01T00:00:00.000Z'))).toBe(true);
    expect(await store.move(r.id, 'cancelling', 'cancelled', new Date('2026-06-01T00:00:00.000Z'))).toBe(true);
    const plain = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000d2', 'asked-2'));
    expect(await store.move(plain.id, 'placing', 'open', new Date('2026-06-01T00:00:00.000Z'), { unlessCancelAsked: true })).toBe(true);
  });
});
