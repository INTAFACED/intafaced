/** Buying and selling a coin at a price of one's own: it waits, it is changed and cancelled, and whatever fails it goes out once. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { add, compare, dec, str, times, ZERO } from '../../../data/decimal';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { exchange, type Exchange } from './exchange.testkit';

const SOL = 'SOL-USDC';
const T0 = Date.parse('2026-12-13T00:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ now: T0, shouldAdvanceTime: true, advanceTimeDelta: 200 });
  vi.stubGlobal('window', new EventTarget());
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

const buy = (price: string, size: Extract<Draft, { do: 'open' }>['size'] = { in: 'base', amount: '2' }, over: object = {}): Draft => ({
  do: 'open',
  market: SOL,
  side: 'long',
  size,
  kind: 'limit',
  price,
  stop: 'none',
  target: 'none',
  ...over,
});
const sell = (price: string, share = '1', over: object = {}): Draft => ({ do: 'close', market: SOL, share, kind: 'limit', price, ...over });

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
async function press(tab: Orders, draft: Draft): Promise<Outcome> {
  const answer = await running(tab.send(await reviewed(tab, draft)));
  await vi.advanceTimersByTimeAsync(1_000);
  return answer;
}
const no = async (tab: Orders, draft: Draft): Promise<string> => {
  const made = await running(tab.review(draft));
  return 'refused' in made ? made.refused : 'reviewed';
};
const rests = (x: Exchange) => x.resting(SOL).map((o) => `${o.side} ${o.remaining} at ${o.price}`);

describe('a coin at a price of one’s own', () => {
  it('waits with its whole price kept aside, and says what reaches the person', async () => {
    const x = exchange();
    const tab = x.tab();
    const made = await reviewed(tab, buy('80'));
    expect(made.words).toBe(
      'Buy 2 SOL at 80 or less, for at most 160.00 USDC. It waits until the price gets there, and until then 160.00 USDC is kept aside for it. Then 1.9992 SOL reaches you, after a fee of about 0.07 USDC.',
    );
    expect(made.preview).toMatchObject({
      size: '2',
      value: '160',
      price: '80',
      worst: null,
      arrives: { asset: 'SOL', amount: '1.9992' },
      before: { free: '1000' },
      after: { free: '840' },
    });
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', filled: '0' });
    expect([rests(x), x.has('USDC')]).toEqual([['buy 2 at 80'], { all: '1000', free: '840' }]);
    x.priceTo(SOL, '80');
    expect([rests(x), x.has('USDC').all, x.has('SOL').all]).toEqual([[], '840', '11.9992']);
  });

  // Catches: an order for a coin that a person has the money for, and no way to it: their dollars lie on the side for futures.
  it('offers one balance where the dollars lie on the other side, and only where both sides would pay', async () => {
    const x = exchange();
    const step = async (spot: string, perps: string) => {
      x.state.mode = { mode: 'standard', spot: [{ asset: 'USDC', free: spot }], perps: [{ asset: 'USDC', free: perps }] };
      const tab = x.tab({ offer: (what) => ({ words: what, start: async () => undefined }) });
      const made = await running(tab.review(buy('80')));
      return 'refused' in made ? [made.refused, made.next?.words] : ['reviewed'];
    };
    expect(await step('0', '200')).toEqual(['next.margin_short', 'balance']);
    expect(await step('100', '60')).toEqual(['next.margin_short', 'balance']);
    expect(await step('100', '59.99')).toEqual(['next.margin_short', undefined]);
    expect(await step('160', '0')).toEqual(['reviewed']);
  });

  it('sells what is free of the coin, which stays the person’s until the price is there', async () => {
    const x = exchange();
    const tab = x.tab();
    const made = await reviewed(tab, sell('120', '0.5'));
    // 5 × 120, less 4 and 1 in ten thousand.
    expect(made.words).toBe(
      'Sell 5 SOL at 120 or more, for about 599.70 USDC after fees of about 0.30 USDC. It waits until the price gets there, and until then the 5 SOL is kept aside for it.',
    );
    expect(made.preview).toMatchObject({ effect: 'shrinks', before: { free: '1000' }, after: { free: '1000' } });
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
    expect([rests(x), x.has('SOL')]).toEqual([['sell 5 at 120'], { all: '10', free: '5' }]);
    // All of it is now what is still free, and that is a part of what the person has (#23634).
    expect((await reviewed(tab, sell('130'))).preview).toMatchObject({ size: '5', effect: 'shrinks', partHeld: true });
    // The order that is changed holds nothing against itself: with all ten in it, all ten go.
    await press(tab, { do: 'change order', orderId: x.resting(SOL)[0]!.venueClientOrderId!, size: '10' });
    const moved = { do: 'change order', orderId: x.resting(SOL)[0]!.venueClientOrderId!, price: '125' } as const;
    const all = (await reviewed(tab, moved)).preview;
    expect([all.size, all.effect, all.partHeld]).toEqual(['10', 'closes', undefined]);
  });

  // Catches: a coin worth less than the smallest order that can't wait for its price here, although the exchange takes all of it at any worth.
  it('sells the last of a coin at any worth, and a small part of more never', async () => {
    const x = exchange();
    const tab = x.tab();
    expect(await no(tab, sell('120', '0.005'))).toBe('trade.below_min_notional');
    await press(tab, sell('130', '0.995'));
    expect(x.has('SOL')).toEqual({ all: '10', free: '0.05' });
    expect(await no(tab, sell('120')), 'the rest is a part while an order keeps the other').toBe('trade.below_min_notional');
    x.fill(x.resting(SOL)[0]!.venueClientOrderId!, '9.95');
    expect((await reviewed(tab, sell('120'))).preview.size).toBe('0.05');
  });

  it.each([
    ['buy', buy('80'), '79.98', '840.04', '10'],
    ['sell', sell('120', '0.5'), '119.99', '1000', '5'],
  ] as const)('moves a coin %s only after cancellation, keeping the exact payment aside', async (side, order, to, dollars, coins) => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, order);
    const old = x.resting(SOL)[0]!.venueClientOrderId!;
    // Halfway between cents, a bid rounds down and an ask up.
    const made = await reviewed(tab, { do: 'move orders', market: SOL, side, by: { in: 'price', amount: '-0.015' } });
    expect(made.preview.moves).toMatchObject([{ order: old, side, to }]);
    const beforeEachSend: string[][] = [];
    x.state.onTheWay = () => beforeEachSend.push(x.resting(SOL).map((o) => o.venueClientOrderId!));
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
    expect(beforeEachSend).toEqual([[old], []]);
    expect(x.orders.get(old)?.status).toBe('canceled');
    expect(rests(x)).toEqual([side === 'buy' ? 'buy 2 at 79.98' : 'sell 5 at 119.99']);
    expect(x.has('USDC')).toEqual({ all: '1000', free: dollars });
    expect(x.has('SOL')).toEqual({ all: '10', free: coins });
  });

  it('is changed and cancelled like every order, on the money it frees itself', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buy('90', { in: 'free', amount: '1' }));
    expect(rests(x)).toEqual(['buy 11.11 at 90']);
    const id = x.resting(SOL)[0]!.venueClientOrderId!;
    expect(await no(tab, { do: 'change order', orderId: id, price: '95' })).toBe('next.margin_short');
    expect(await no(tab, { do: 'change order', orderId: id, price: '100.2', size: '2' })).toBe('next.fills_at_once');
    expect(await press(tab, { do: 'change order', orderId: id, price: '85' })).toMatchObject({ result: 'accepted' });
    expect(rests(x)).toEqual(['buy 11.11 at 85']);
    const next = x.resting(SOL)[0]!.venueClientOrderId!;
    const out: Draft = { do: 'cancel', orders: [next], market: SOL };
    expect((await reviewed(tab, out)).preview).toMatchObject({
      before: { free: '55.65', marginUsed: '20944.35' },
      after: { free: '1000', marginUsed: '20000' },
    });
    expect(await press(tab, out)).toMatchObject({ result: 'accepted' });
    expect([rests(x), x.has('USDC').free]).toEqual([[], '1000']);
  });

  it('refuses in words what can’t be meant or can’t be done', async () => {
    const tab = exchange().tab();
    expect(await no(tab, buy('80', { in: 'base', amount: '13' }))).toBe('next.margin_short');
    expect(await no(tab, buy('80', { in: 'quote', amount: '5' }))).toBe('trade.below_min_notional');
    expect(await no(tab, buy('80', { in: 'risk', amount: '5' }))).toBe('next.not_for_coins');
    expect(await no(tab, buy('80.001'))).toBe('next.price_step');
    expect(await no(tab, buy('800'))).toBe('next.limit_past_worst');
    expect(await no(tab, buy('80', undefined, { stop: '70' }))).toBe('next.not_for_coins');
    expect(await no(tab, sell('12'))).toBe('next.limit_past_worst');
    expect(await no(tab, { ...buy('120', { in: 'base', amount: '11' }), side: 'short' } as Draft)).toBe('next.not_enough');
  });

  it('goes out once whatever becomes of the answer, and a sale counts as an order that could sell twice', async () => {
    for (const draft of [buy('80'), sell('120', '0.2')])
      for (const fault of ['cut after', 'cut before'] as const) {
        const x = exchange();
        const tab = x.tab();
        x.state.settle = false;
        x.faults.set(SOL, fault);
        const made = await reviewed(tab, draft);
        expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
        // The same press again, and a new review in this tab and in another one.
        expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
        x.faults.clear();
        expect([await no(tab, draft), await no(x.tab(), draft), x.state.submits]).toEqual(['next.held', 'next.held', 1]);
        expect(rests(x)).toHaveLength(fault === 'cut after' ? 1 : 0);
        // Once the exchange answers for it, the person hears what became of it, and nothing goes out by itself.
        x.state.settle = true;
        const stop = tab.start();
        await vi.advanceTimersByTimeAsync(20_000);
        expect([await no(tab, draft), x.state.submits]).toEqual([fault === 'cut after' ? 'next.arrived' : 'reviewed', 1]);
        stop();
      }
  });

  it('leaves the old order when it can’t be cancelled, and says so when only the new one is refused', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buy('80'));
    const id = x.resting(SOL)[0]!.venueClientOrderId!;
    x.faults.set(SOL, 'cancels');
    expect(await press(tab, { do: 'change order', orderId: id, price: '81' })).toMatchObject({ result: 'refused' });
    expect(rests(x)).toEqual(['buy 2 at 80']);
    x.faults.set(SOL, 'orders');
    const answer = await press(tab, { do: 'change order', orderId: id, price: '81' });
    expect(answer).toMatchObject({ result: 'refused', words: expect.stringContaining("The new order wasn't placed.") });
    expect([rests(x), x.has('USDC').free]).toEqual([[], '1000']);
  });
});

/** The same small generator everywhere, so that a failure can be run again. */
const chance = (seed: number) => () => {
  seed = (seed * 48_271) % 2_147_483_647;
  return seed / 2_147_483_647;
};

it('over many orders, prices and faults: what was reviewed is what the exchange holds, once, and never more than there is', async () => {
  let sent = 0;
  let filled = 0;
  for (let seed = 1; seed <= 8; seed += 1) {
    const luck = chance(seed * 7_919);
    const pick = <T>(of: readonly T[]): T => of[Math.floor(luck() * of.length)]!;
    const x = exchange();
    const tab = x.tab();
    let now = 100;
    for (let turn = 0; turn < 20; turn += 1) {
      /** Up to a tenth away from the price of now, on the side where it waits. */
      const from = (way: 1 | -1) => (now * (1 + way * (0.005 + luck() * 0.1))).toFixed(2);
      const [low, high] = [from(-1), from(1)];
      const mine = x.resting(SOL);
      const draft = pick<() => Draft>([
        () => buy(low, { in: 'quote', amount: String(20 + Math.floor(luck() * 200)) }),
        () => buy(low, { in: 'free', amount: pick(['0.25', '0.5', '1']) }),
        () => sell(high, pick(['0.1', '0.333', '1'])),
        () =>
          mine[0] ? { do: 'change order', orderId: mine[0].venueClientOrderId!, price: mine[0].side === 'buy' ? low : high } : sell(high),
        () => ({ do: 'cancel', orders: 'all', market: SOL }),
      ])();
      const fault = pick(['cut after', 'orders', null, null, null] as const);
      if (fault) x.faults.set(SOL, fault);
      const before = new Set(x.orders.keys());
      const made = await running(tab.review(draft));
      if (!('refused' in made)) {
        const answer = await running(tab.send(made));
        await running(tab.send(made));
        const fresh = [...x.orders].filter(([id]) => !before.has(id)).map(([, o]) => o);
        expect(fresh.length).toBeLessThanOrEqual(1);
        const [one] = fresh;
        if (one) {
          sent += 1;
          expect(one.amount).toBe(made.preview.size);
          expect(made.words).toContain(
            draft.do === 'change order'
              ? 'The old order is cancelled first'
              : `at ${str(dec(one.price)!)} or ${one.side === 'buy' ? 'less' : 'more'}`,
          );
          expect(answer.result).not.toBe('refused');
        } else expect(answer.result === 'accepted' && draft.do !== 'cancel').toBe(false);
      }
      x.faults.clear();
      if (luck() < 0.5) {
        now = Number((85 + luck() * 30).toFixed(2));
        x.priceTo(SOL, now.toFixed(2));
      }
      await vi.advanceTimersByTimeAsync(9_000);
      // What waits never needs more than there is, in dollars or in the coin, and nothing is ever owed.
      for (const asset of ['USDC', 'SOL'] as const) expect(compare(dec(x.has(asset).free)!, ZERO)).toBeGreaterThanOrEqual(0);
      const kept = x.resting(SOL).reduce((sum, o) => (o.side === 'buy' ? add(sum, times(dec(o.remaining)!, dec(o.price)!)) : sum), ZERO);
      expect(compare(kept, dec(x.has('USDC').all)!)).toBeLessThanOrEqual(0);
    }
    filled += x.took.length;
  }
  expect(sent).toBeGreaterThan(20);
  expect(filled).toBeGreaterThan(8);
});

it('asks again when a waiting bid would now fill and take a different fee', async () => {
  const x = exchange();
  const tab = x.tab();
  const offer = await reviewed(tab, buy('99'));
  expect(offer.preview.worst).toBeNull();
  x.priceTo(SOL, '98.99');
  const sent = await running(tab.send(offer));
  expect(sent.result).toBe('refused');
  expect(x.resting(SOL)).toHaveLength(0);
  const now = await reviewed(tab, buy('99'));
  expect(now.preview.fee).not.toEqual(offer.preview.fee);
});

it('keeps a marketable limit when the best offer improves by a tick at the same rate', async () => {
  const x = exchange();
  const tab = x.tab();
  const offer = await reviewed(tab, buy('100.02'));
  expect(offer.preview.worst).toBe('100.02');
  x.priceTo(SOL, '99.99');
  expect((await running(tab.send(offer))).result).toBe('accepted');
});

// One coin fills at the best bid, another a level down. The exchange charges each at its own price.
function twoBids(second: string, rate = '10') {
  const gross = add(dec('99.99')!, dec(second)!);
  const charge = (bps: string) => str(times(gross, dec(bps)!) / 10000n);
  return {
    role: 'taker' as const,
    fill: { known: true as const, value: { amount: '2', averagePrice: str(gross / 2n) } },
    rates: { makerFeeBps: { known: true as const, value: '4' }, takerFeeBps: { known: true as const, value: rate } },
    venueFee: { known: true as const, value: { asset: 'USDC', amount: charge(rate) } },
    builderFee: { known: true as const, value: { asset: 'USDC', amount: charge('1') } },
    builderFeeBps: '1',
  };
}
it('lets a sale take two bids when only the deeper bid moves within the limit at the same rates', async () => {
  const x = exchange(),
    tab = x.tab();
  x.state.coinQuote = twoBids('99.98');
  const offer = await reviewed(tab, sell('99.95', '0.2'));
  expect(offer.preview.size).toBe('2');
  x.state.coinQuote = twoBids('99.97');
  expect((await running(tab.send(offer))).result).toBe('accepted');
  expect(x.has('SOL').all).toBe('8');
});
it('asks again for a different taker rate even if the fee reads the same to the cent', async () => {
  const x = exchange(),
    tab = x.tab();
  x.state.coinQuote = twoBids('99.98');
  const offer = await reviewed(tab, sell('99.95', '0.2'));
  x.state.coinQuote = twoBids('99.98', '10.001');
  expect((await running(tab.send(offer))).result).toBe('refused');
  expect(x.state.submits).toBe(0);
});
