import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlSpotConditionalStore, type SpotConditional } from './spot-conditional-store.js';
import { createTradeDatabase } from '../trade-database.testkit.js';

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
  termsAt: new Date('2026-11-17T12:00:00Z'),
  ...over,
});

describe('SqlSpotConditionalStore on Postgres (trade.user_venue_spot_conditionals)', () => {
  let db: TestDatabase | undefined;
  let store: SqlSpotConditionalStore;
  beforeAll(async () => {
    db = await createTradeDatabase();
    store = new SqlSpotConditionalStore(db.sql);
  });
  afterAll(async () => {
    await db?.drop();
  });

  // Catches: a stop that gave up and nobody hears of it, or everybody whose stop failed long ago told of it now.
  it('hands out what a stop left behind until its person was told, and nothing of one that failed before that was kept', async () => {
    const at = new Date('2026-12-01T00:00:00.000Z');
    const [left, old] = [
      await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000f1', 'sl-left', { status: 'firing' })),
      await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000f2', 'sl-old', { status: 'firing' })),
    ];
    expect(await store.move(left.id, 'firing', 'failed', at, { failure: 'TEST', unprotected: a('0.600000000000000001') })).toBe(true);
    expect(await store.move(old.id, 'firing', 'failed', at, { failure: 'TEST' })).toBe(true);
    expect((await store.untoldFailures()).map(({ id, unprotected }) => ({ id, unprotected }))).toEqual([
      { id: left.id, unprotected: a('0.600000000000000001') },
    ]);
    await store.markTold(left.id, at);
    expect(await store.untoldFailures()).toEqual([]);
    // Once told, or with nothing left behind, an ended stop never changes again.
    for (const [id, set] of [
      [left.id, db!.sql`told_at = now()`],
      [left.id, db!.sql`unprotected = 1`],
      [old.id, db!.sql`told_at = now()`],
    ] as const)
      await expect(db!.sql`UPDATE trade.user_venue_spot_conditionals SET ${set} WHERE id = ${id}`).rejects.toThrow(
        'only a live order changes',
      );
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

  // Catches: a stop moved just before its owner froze the account that passes for an old one, or an old one that passes for new because it fired.
  it('knows since when a stop stands as it is: a new price counts from then, and nothing else that happens to it does', async () => {
    const at = (day: number) => new Date(`2026-12-0${day}T00:00:00.000Z`);
    const prices = { kind: 'stop_limit', triggerPrice: a('95'), limitPrice: a('94'), takeProfitPrice: null, status: 'armed' } as const;
    const r = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000e1', 'since-1', prices));
    const since = async () => (await store.get(USER, r.id))!.termsAt;
    expect(await since()).toEqual(r.createdAt);
    await store.reprice(r.id, 'armed', a('95'), a('94'), at(1));
    expect(await since()).toEqual(r.createdAt);
    for (const [day, trigger, limit] of [
      [2, '96', '94'],
      [3, '96', '95'],
    ] as const) {
      await store.reprice(r.id, 'armed', a(trigger), a(limit), at(day));
      expect(await since()).toEqual(at(day));
    }
    await db!.sql`UPDATE trade.user_venue_spot_conditionals SET terms_at = ${at(1)} WHERE id = ${r.id}`;
    await store.move(r.id, 'armed', 'firing', at(5));
    expect(await since()).toEqual(at(3));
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
