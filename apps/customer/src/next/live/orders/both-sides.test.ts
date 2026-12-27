/** Buys and sells of one future that both wait: the exchange holds the margin of the larger side, once, and every sum of a review says so. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueOrder, VenuePosition } from '../../../features/trade/plain';
import type { Draft, Outcome, Reviewed } from '../../plug';
import { dec, str } from './amounts';
import { freed, keepers, kept, type Held } from './aside';
import type { Orders } from './engine';
import { exchange, type Exchange } from './exchange.testkit';

const [SOL, BTC] = ['SOL-PERP', 'BTC-PERP'] as const;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});

async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await running(tab.review(draft));
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
async function sent(tab: Orders, made: Reviewed): Promise<Outcome> {
  const answer = await running(tab.send(made));
  await vi.advanceTimersByTimeAsync(1_000);
  return answer;
}
type Open = Extract<Draft, { do: 'open' }>;
const waits = (side: 'long' | 'short', amount: string, over: Partial<Open> = {}): Open => ({
  do: 'open',
  market: SOL,
  side,
  size: { in: 'base', amount },
  kind: 'limit',
  price: side === 'long' ? '90' : '110',
  stop: 'none',
  target: 'none',
  ...over,
});
/** What the review says before and after is what the exchange holds, before and after. */
async function agrees(x: Exchange, tab: Orders, draft: Draft): Promise<Reviewed> {
  const now = [x.free(), x.aside()];
  const made = await reviewed(tab, draft);
  expect([made.preview.before.free, made.preview.before.marginUsed], 'before').toEqual(now);
  expect(await sent(tab, made)).toMatchObject({ result: 'accepted' });
  expect([made.preview.after.free, made.preview.after.marginUsed], 'after').toEqual([x.free(), x.aside()]);
  return made;
}
/** 100,000 in all, at 5x. A purchase of 500 at 90 waits, and keeps 9,000. */
async function waiting(): Promise<{ x: Exchange; tab: Orders }> {
  const x = exchange();
  x.state.counts = true;
  const tab = x.tab();
  await agrees(x, tab, waits('long', '500'));
  expect([x.aside(), x.free()]).toEqual(['9000', '91000']);
  return { x, tab };
}
const idOf = (x: Exchange, side: 'buy' | 'sell') => x.resting(SOL).find((o) => o.side === side)!.venueClientOrderId!;

describe('where buys and sells of one future wait, the larger side is held for both', () => {
  // Catches: "Set aside $9,000 → $13,400" where the exchange still holds 9,000.
  it('a sale beside a larger purchase takes nothing, and says why', async () => {
    const { x, tab } = await waiting();
    const made = await agrees(x, tab, waits('short', '200'));
    expect(made.preview).toMatchObject({ margin: '4400', shares: '4400', after: { free: '91000', marginUsed: '9000' } });
    expect(made.words).toContain('4,400.00 USDC of its margin is already kept aside for your waiting purchases.');
    // 400 more at 110 are 8,800: together 13,200, of which 4,200 are new.
    const more = await agrees(x, tab, waits('short', '400'));
    expect(more.preview).toMatchObject({ margin: '8800', shares: '4600', after: { free: '86800', marginUsed: '13200' } });
  });

  it('cancelling the smaller side frees nothing, and the larger one only what it holds more', async () => {
    for (const [side, free] of [
      ['sell', '91000'],
      ['buy', '95600'],
    ] as const) {
      const { x, tab } = await waiting();
      await agrees(x, tab, waits('short', '200'));
      await agrees(x, tab, { do: 'cancel', orders: [idOf(x, side)], market: SOL });
      expect(x.free()).toBe(free);
    }
    const { x, tab } = await waiting();
    await agrees(x, tab, waits('short', '200'));
    await agrees(x, tab, { do: 'cancel', orders: 'all', market: SOL });
    expect([x.free(), x.aside()]).toEqual(['100000', '0']);
  });

  it('an order that gets another price or size counts beside the other side', async () => {
    const { x, tab } = await waiting();
    await agrees(x, tab, waits('short', '200'));
    await agrees(x, tab, { do: 'change order', orderId: idOf(x, 'buy'), price: '80' });
    await agrees(x, tab, { do: 'change order', orderId: idOf(x, 'sell'), size: '600' });
    expect(x.aside()).toBe('13200');
    await agrees(x, tab, { do: 'move orders', market: SOL, by: { in: 'price', amount: '1' } });
  });

  // Catches: "You need 4,000 USDC more" for an order that the exchange takes.
  it('the most that fits on the smaller side counts what the larger one already holds, and is taken', async () => {
    const { x, tab } = await waiting();
    const all = (side: 'long' | 'short'): Open => waits(side, '0', { size: { in: 'free', amount: '1' } });
    const made = await agrees(x, tab, all('short'));
    // 91,000 free and 9,000 held: 100,000 at 5x less the fee.
    expect(Number(made.preview.margin)).toBeGreaterThan(99_800);
    // The other way round there is nothing to share.
    const again = await waiting();
    const more = await agrees(again.x, again.tab, all('long'));
    expect(Number(more.preview.margin)).toBeLessThan(91_000);
    expect(more.preview.shares).toBeUndefined();
  });

  it('a ladder, and a leverage that changes first', async () => {
    const { x, tab } = await waiting();
    const ladder = { do: 'ladder', market: SOL, side: 'short', from: '110', to: '120', count: 3, stop: 'none', target: 'none' } as const;
    await agrees(x, tab, { ...ladder, size: { in: 'base', amount: '300' } });
    await agrees(x, tab, waits('short', '100', { leverage: '2' }));
    await agrees(x, tab, { do: 'leverage', market: SOL, leverage: '10', marginMode: 'cross' });
  });

  // Catches: 5,050 told as free again for an order that the exchange holds 10,100 for, since half of it has filled.
  it('an order that is filled in half holds the margin of all of it until it is cancelled, changed or moved', async () => {
    const then: [Draft['do'], (x: Exchange) => Draft, string][] = [
      ['cancel', (x) => ({ do: 'cancel', orders: [idOf(x, 'buy')], market: SOL }), '0'],
      ['change order', (x) => ({ do: 'change order', orderId: idOf(x, 'buy'), price: '90' }), '4500'],
      ['move orders', () => ({ do: 'move orders', market: SOL, by: { in: 'price', amount: '-11' } }), '4500'],
    ];
    for (const [what, draft, holds] of then) {
      const x = exchange();
      x.state.counts = true;
      const tab = x.tab();
      x.faults.set(SOL, 'half');
      await sent(tab, await reviewed(tab, waits('long', '500', { price: '101' })));
      x.faults.delete(SOL);
      expect(x.resting(SOL), what).toMatchObject([{ remaining: '250', locked: '10100' }]);
      const behind = String(Number(x.aside()) - 10_100);
      await agrees(x, tab, draft(x));
      expect(Number(x.aside()) - Number(behind), what).toBe(Number(holds));
    }
  });

  it('each market by itself', async () => {
    const { x, tab } = await waiting();
    await agrees(x, tab, waits('short', '100', { market: BTC, size: { in: 'base', amount: '0.1' }, price: '55000' }));
    expect(x.aside()).toBe('10100');
  });
});

describe('what the sums rest on', () => {
  const order = (side: 'buy' | 'sell', remaining: string, price: string, more: Partial<VenueOrder> = {}) =>
    ({
      symbol: SOL,
      side,
      amount: remaining,
      remaining,
      price,
      locked: str((dec(remaining)! * dec(price)!) / dec('5')!),
      lockedAsset: 'USDC',
      reduceOnly: false,
      ...more,
    }) as VenueOrder;
  const long = { symbol: SOL, side: 'long', size: '5', leverageBps: 50_000 } as VenuePosition;
  const held = (orders: VenueOrder[], positions: VenuePosition[] = [], practice?: true): Held => ({
    summary: null,
    orders,
    positions,
    status: { venue: practice ? { practice } : {} },
  });
  const [buy, sell] = [order('buy', '10', '90'), order('sell', '4', '110')];
  const said = (one: Held) => {
    const sum = kept(one);
    return sum === null ? null : str(sum);
  };

  it('the practice exchange holds every order by itself', () => {
    expect([said(held([buy, sell])), said(held([buy, sell], [], true))]).toEqual(['180', '268']);
    expect([str(freed([sell], held([buy, sell]))!), str(freed([sell], held([buy, sell], [], true))!)]).toEqual(['0', '88']);
    const keep = (one: Held) => keepers(one).map(({ order: { side }, keeps }) => [side, str(keeps)]);
    expect([keep(held([buy, sell])), keep(held([buy, sell], [], true))]).toEqual([
      [['buy', '180']],
      [
        ['buy', '180'],
        ['sell', '88'],
      ],
    ]);
  });

  // Catches: "Set aside" without the 0.60 that the test exchange keeps for the fee of a stop, and that stop gone from "Behind orders" (#19256).
  it('what is listed for an order that only closes is held beside the larger side', () => {
    const exit = order('sell', '10', '80', { reduceOnly: true, locked: '0.6' });
    const all = held([buy, sell, exit]);
    expect([said(held([buy, exit])), said(all), said(held([exit], [long]))]).toEqual(['180.6', '180.6', '0.6']);
    expect(keepers(all).map(({ keeps }) => str(keeps))).toEqual(['180', '0.6']);
    expect([str(freed([exit], all)!), str(freed([buy], all)!)]).toEqual(['0.6', '92']);
  });

  it('against an open trade: known where that side can’t be the larger one, and never guessed where it can', () => {
    // 4 only close a part of the 5. 8 go past it, but by themselves they need no more than the purchases.
    expect([said(held([buy, sell], [long])), said(held([buy, order('sell', '8', '110')], [long]))]).toEqual(['180', '180']);
    expect(said(held([buy, order('sell', '12', '110')], [long]))).toBeNull();
    expect(freed([buy], held([buy, order('sell', '12', '110')], [long]))).toBeNull();
  });

  // Catches: the page of somebody with 900 orders against an open trade, which stood still for seconds at every new price.
  it('a thousand orders against an open trade: each is read a few times, not once for each of the others', () => {
    let read = 0;
    const many = Array.from({ length: 1_000 }, (_, i) => ({
      ...order('sell', '1', '110', { locked: i === 0 ? '0' : '22' }),
      get remaining() {
        read += 1;
        return '1';
      },
    }));
    const all = held(many, [long], true);
    expect([said(all), keepers(all).length]).toEqual(['21978', 999]);
    expect(read).toBeLessThan(20 * many.length);
  });

  // Catches: 180 told as kept where the exchange holds 450, because 15 of the 25 have filled.
  it('an order for a future that is filled in part: all it was sent with, and on the practice exchange what is left', () => {
    const part = order('buy', '10', '90', { amount: '25', locked: '450' });
    expect([said(held([part])), said(held([part, sell])), str(freed([part], held([part, sell]))!)]).toEqual(['450', '450', '362']);
    expect(said(held([{ ...part, locked: '180' }], [], true))).toBe('180');
    // Against an open trade of 5, 4 are left of 8: whether they still count as 8, the exchange doesn't say.
    const against = order('sell', '4', '110', { amount: '8', locked: '176' });
    expect([said(held([against], [long])), said(held([{ ...against, amount: '5' }], [long]))]).toEqual([null, '0']);
  });
});
