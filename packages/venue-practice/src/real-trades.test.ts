import { describe, expect, it, vi } from 'vitest';
import { AddressReaderError, type RealCoins, type RealFill, type RealFunding } from '@intafaced/address-reader';
import { parseAmount as a, sum, ZERO } from '@intafaced/ledger-client/money';
import type { AccountTrades } from '@intafaced/venue-contracts';
import { fundingFor, RealTrades, tradesOf, type TradeReads } from './real-trades.js';

const ADDRESS = `0x${'ab'.repeat(20)}`;
const [YOU, OTHER] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const HOUR = 3_600_000;
const AT = Date.parse('2026-12-20T09:20:00Z');
const NO_COINS: RealCoins = { prices: new Map(), pairs: new Map(), named: new Map() };
let n = 0;
const fill = (side: 'buy' | 'sell', size: string, before: string, atMs: number, more: Partial<RealFill> = {}): RealFill => ({
  id: String(++n),
  orderId: String(n),
  coin: 'BTC',
  side,
  price: a('50000'),
  size: a(size),
  before: a(before),
  made: null,
  taker: true,
  fee: a('0.1'),
  feeCoin: 'USDC',
  liquidates: false,
  atMs,
  ...more,
});
const paid = (atMs: number, amount: string, more: Partial<RealFunding> = {}): RealFunding => ({
  coin: 'BTC',
  size: a('1'),
  rate: a('0.0001'),
  amount: a(amount),
  atMs,
  ...more,
});
const made = (fills: readonly RealFill[]) => sum(fills.map((one) => (one.made ?? ZERO) - (one.feeCoin === 'USDC' ? one.fee : ZERO)));

function reading(more: Partial<TradeReads> = {}) {
  const warned: string[] = [];
  const reads: TradeReads = {
    coins: async () => NO_COINS,
    fills: async () => ({ fromMs: null, lines: [] }),
    fillsByTime: async () => ({ fromMs: 0, lines: [], truncated: false }),
    funding: async () => [],
    role: async () => ({ is: 'account' }),
    others: async () => [],
    loans: async () => [],
    ...more,
  };
  let now = AT + 1_000 * HOUR;
  const all = new RealTrades(reads, { now: () => now, warn: (words) => warned.push(words) });
  const until = (visitor: string, done: (one: AccountTrades) => boolean) =>
    vi.waitFor(() => {
      const told = all.tell(visitor, { address: null, seen: null });
      if (!told || !done(told)) throw new Error('not yet');
      return told;
    });
  return { all, warned, until, later: (ms: number) => (now += ms) };
}
const over = (one: AccountTrades) => one.state === 'failed' || (one.state === 'here' && one.coming === null);

describe('every fill stands somewhere', () => {
  // Catches: a result that is in no sum and is not named, or counted in a trade and beside it: the total then differs from the exchange's fills.
  it('in a trade or in what is told apart, together to the last digit', () => {
    let seed = 11;
    const pick = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most;
    for (let run = 0; run < 100; run++) {
      const fills: RealFill[] = [];
      for (const coin of ['BTC', 'ETH', 'xyz:TSLA']) {
        let held = a(`${pick(3)}`);
        for (let i = 0; i < 25; i++) {
          const size = a(`${pick(3)}.${1 + pick(9)}`),
            side = pick(2) ? 'buy' : 'sell',
            less = held !== ZERO && held > ZERO === (side === 'sell');
          fills.push({
            ...fill(side, '1', '0', AT + fills.length * HOUR),
            coin,
            size,
            before: held,
            made: less ? a(`${pick(2) ? '-' : ''}${pick(90)}.${1 + pick(999_998)}`) : null,
            fee: a(`0.${1 + pick(999_998)}`),
            feeCoin: pick(12) ? 'USDC' : 'HYPE',
          });
          held += side === 'buy' ? size : -size;
        }
      }
      const told = tradesOf(fills, NO_COINS);
      expect(sum(told.trades.map(({ result }) => result)) + told.apartResult).toBe(made(fills));
      expect(told.trades.length + told.cut).toBeGreaterThan(0);
    }
  });

  // Catches: funding of a shared day given to one of two trades, or lost.
  it('and so does every payment for holding', () => {
    const day = Date.parse('2026-12-01T00:00:00Z');
    const { whole } = tradesOf(
      [
        fill('buy', '1', '0', day + 1.5 * HOUR),
        fill('sell', '1', '1', day + 3.5 * HOUR, { made: a('5') }),
        fill('buy', '1', '0', day + 5.5 * HOUR),
        fill('sell', '1', '1', day + 7.5 * HOUR, { made: a('5') }),
        fill('buy', '1', '0', day + 30.5 * HOUR),
        fill('sell', '1', '1', day + 32.5 * HOUR, { made: a('5') }),
      ],
      NO_COINS,
    );
    const rows = [paid(day, '-0.4', { samples: 4 }), paid(day + 24 * HOUR, '-0.3', { samples: 2 }), paid(day + 99 * HOUR, '-7')];
    const { of, apart } = fundingFor(whole, rows);
    expect(whole.map((one) => of.get(one))).toEqual([
      { heldPaid: ZERO, whole: false },
      { heldPaid: ZERO, whole: false },
      { heldPaid: a('-0.3'), whole: true },
    ]);
    expect(apart).toBe(a('-7.4'));
  });

  // Catches: a short that ended seconds after the hour called whole with nothing paid, while the day's one row holds it and a long.
  it('and a day’s row of a long and a short is neither’s', () => {
    const day = Date.parse('2026-12-01T00:00:00Z');
    const { whole } = tradesOf(
      [
        fill('sell', '1', '0', day + 4.5 * HOUR),
        fill('buy', '1', '-1', day + 5 * HOUR + 5_000, { made: a('5') }),
        fill('buy', '1', '0', day + 8.5 * HOUR),
        fill('sell', '1', '1', day + 10.5 * HOUR, { made: a('5') }),
      ],
      NO_COINS,
    );
    const { of, apart } = fundingFor(whole, [paid(day, '-3', { samples: 3 })]);
    expect(whole.map((one) => of.get(one))).toEqual([
      { heldPaid: ZERO, whole: false },
      { heldPaid: ZERO, whole: false },
    ]);
    expect(apart).toBe(a('-3'));
  });
});

describe('reading a public address', () => {
  const newest = [fill('buy', '1', '0', AT + 90 * HOUR), fill('sell', '1', '1', AT + 91.5 * HOUR, { made: a('20') })];
  const older = [fill('sell', '2', '0', AT), fill('buy', '2', '-2', AT + 2.5 * HOUR, { made: a('-30') })];

  it('tells the newest first, then all of them with what holding them cost, and an unchanged list only once', async () => {
    let go!: () => void;
    const slow = new Promise<void>((take) => (go = take));
    const { all, until } = reading({
      fills: async () => ({ fromMs: AT + 80 * HOUR, lines: newest }),
      fillsByTime: async () => (await slow, { fromMs: 0, lines: older, truncated: false }),
      funding: async () => [paid(AT + 91 * HOUR - 20 * 60_000, '-1.5')],
    });
    expect(all.tell(YOU, { address: ADDRESS, seen: null })).toMatchObject({ state: 'reading', trades: [] });
    const soon = await until(YOU, ({ state }) => state === 'here');
    expect(soon).toMatchObject({ coming: 'older', tradesFrom: new Date(newest[0]!.atMs), trades: [{ side: 'long', result: a('19.8') }] });
    expect(all.tell(YOU, { address: null, seen: soon.version })!.trades).toBeNull();
    go();
    const end = await until(YOU, over);
    expect(end).toMatchObject({ tradesFrom: new Date(AT), olderUnread: false, cut: 0, open: 0, apartResult: ZERO, fundingApart: ZERO });
    expect(end.trades!.map(({ side, held }) => [side, held])).toEqual([
      ['long', { heldPaid: a('-1.5'), whole: true }],
      // three hours, and the exchange tells of none
      ['short', { heldPaid: ZERO, whole: false }],
    ]);
  });

  // Catches: a history with a hole in it told as whole, because the older pages didn't come.
  it('says from which day on it is whole when the older ones don’t come, and names nobody in the log', async () => {
    const { all, until, warned } = reading({
      fills: async () => ({ fromMs: AT + 80 * HOUR, lines: newest }),
      fillsByTime: () => Promise.reject(new AddressReaderError('down', 'fillsWindow answered HTTP 500')),
      funding: async () => null,
    });
    all.tell(YOU, { address: ADDRESS, seen: null });
    const end = await until(YOU, over);
    expect(end).toMatchObject({ state: 'here', tradesFrom: new Date(newest[0]!.atMs), olderUnread: true, fundingApart: null });
    expect(end.trades).toHaveLength(1);
    expect(warned.join()).not.toContain('0x');
  });

  // Catches: an answer that never came told as an account that never traded.
  it('says “no trades” only when the exchange does, and reads the account behind a key that only trades', async () => {
    const broken = reading({ fills: () => Promise.reject(new AddressReaderError('down', 'no answer')) });
    broken.all.tell(YOU, { address: ADDRESS, seen: null });
    expect(await broken.until(YOU, over)).toMatchObject({ failure: 'no_answer' });
    const empty = reading({ others: async () => [{ name: 'Scalps', address: `0x${'cd'.repeat(20)}` }] });
    empty.all.tell(YOU, { address: ADDRESS, seen: null });
    expect(await empty.until(YOU, over)).toMatchObject({ failure: 'no_trades', others: [{ name: 'Scalps' }] });
    const owner = `0x${'ef'.repeat(20)}`;
    const key = reading({
      role: async () => ({ is: 'trading key', of: owner }),
      fills: async (address) => ({ fromMs: null, lines: address === owner ? newest : [] }),
    });
    key.all.tell(YOU, { address: ADDRESS, seen: null });
    expect(await key.until(YOU, over)).toMatchObject({ byKey: true, address: owner, state: 'here' });
    expect(reading().all.tell(YOU, { address: 'my seed words', seen: null })).toMatchObject({ failure: 'not_an_address' });
  });

  // Catches: one person's address or trades told to another, and an address kept after its time.
  it('is told to whoever asked for it, and forgotten after a quarter of an hour', async () => {
    const fills = vi.fn(async () => ({ fromMs: null, lines: newest }));
    const { all, until, later } = reading({ fills });
    all.tell(YOU, { address: ADDRESS, seen: null });
    await until(YOU, over);
    expect(all.tell(OTHER, { address: null, seen: null })).toBeNull();
    // Catches: a second screen that waits a whole minute again for a busy account, and an old answer told as today's.
    const again = all.tell(OTHER, { address: ADDRESS.toUpperCase().replace('0X', '0x'), seen: null });
    expect([again?.state, fills.mock.calls.length]).toEqual(['here', 1]);
    later(6 * 60_000);
    all.tell('third', { address: ADDRESS, seen: null });
    expect(fills).toHaveBeenCalledTimes(2);
    later(16 * 60_000);
    expect(all.tell(YOU, { address: null, seen: null })).toBeNull();
  });
});
