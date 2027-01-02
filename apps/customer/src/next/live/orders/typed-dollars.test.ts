/**
 * Dollars typed into a trade in a market whose list counts in another dollar coin (#21925): the size is never worth more than was typed, and the ticket says
 * it in dollars before the review does. Worked out by hand at 0.995, at 1.005 and without a rate. TEST figures.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import type { VenueApi } from '../../../features/trade/venue-api';
import { reviewedFirst } from '../../base/at-once-asks';
import { noBetter } from '../../base/cents';
import { cmp, mul } from '../../base/dec';
import type { Dec, Draft, Order } from '../../plug';
import type { Facts } from '../../plug/lines';
import { leave } from '../lines/leave';
import { exchange } from './exchange.testkit';
import { bringRarer } from './rarer-later';

beforeAll(() => bringRarer());

/** The exchange of the other order tests, where BTC counts in USDH and each list has money of its own: 80,000 USDH free, steps of 0.001 BTC. */
function desk(first: Dec | null) {
  const x = exchange();
  const venue: VenueApi = x.asked.venue;
  const usdh = { known: true, value: { name: 'TEST', collateralAsset: 'USDH', marginMode: 'cross' } } as const;
  const there: VenueApi = {
    ...venue,
    async markets(...ask) {
      const now = await venue.markets(...ask);
      if (!now.ok) return now;
      const value = now.data.value.map((one) => (one.symbol === 'BTC-PERP' ? { ...one, marginAccount: usdh } : one));
      return { ...now, data: { ...now.data, value } };
    },
    async accountSummary(...ask) {
      const now = await venue.accountSummary(...ask);
      return now.ok ? { ...now, data: { ...now.data, value: { ...now.data.value, asset: 'USDC-PERP' as VenueWithdrawalAsset } } } : now;
    },
  };
  let rate = first;
  const tab = x.tab({ venue: () => there, rate: () => rate });
  const seal = async (draft: Draft) => {
    const sealed = await tab.review(draft);
    if ('refused' in sealed) throw new Error(`${sealed.refused}: ${sealed.words}`);
    return sealed;
  };
  return { x, tab, seal, rateTo: (to: Dec | null) => void (rate = to) };
}
type Open = Extract<Draft, { do: 'open' }>;
const buy = (size: Open['size'], more: Partial<Open> = {}): Open => ({
  do: 'open',
  market: 'BTC-PERP',
  side: 'long',
  size,
  kind: 'limit',
  price: '40000',
  stop: '39000',
  target: 'none',
  ...more,
});
const band = (size: Open['size']): Draft => ({
  do: 'ladder',
  market: 'BTC-PERP',
  side: 'long',
  size,
  from: '40000',
  to: '41000',
  count: 2,
  stop: '39000',
  target: 'none',
});
const RATES = ['1', '0.995', '1.005'] as const;

describe('an amount in dollars', () => {
  // 10,000 is 10,050.25 USDH at 0.995 and 9,950.24 at 1.005: 0.251 and 0.248 BTC at 40,000, which are $9,989.80 and $9,969.60.
  // Catches: 0.25 BTC at 1.005, which is $10,050 where $10,000 was typed.
  it('is turned into the coin once, and never comes to more than was typed', async () => {
    const made = await Promise.all(RATES.map((rate) => desk(rate).seal(buy({ in: 'quote', amount: '10000' }))));
    expect(made.map(({ preview }) => [preview.size, preview.value])).toEqual([
      ['0.25', '10000'],
      ['0.251', '9989.8'],
      ['0.248', '9969.6'],
    ]);
    // what was typed stays as it was typed
    for (const { draft } of made) expect(draft).toMatchObject({ size: { in: 'quote', amount: '10000' } });
  });

  // $9,969.60 is exactly 9,920 USDH and 0.248 BTC. Catches: rounded up, a hair less buys that too.
  it('never rounds up, not by the last digit', async () => {
    const size = async (amount: Dec) => (await desk('1.005').seal(buy({ in: 'quote', amount }))).preview.size;
    expect([await size('9969.6'), await size('9969.599999999999999999')]).toEqual(['0.248', '0.247']);
  });

  // 30,000 is 30,150.75 and 29,850.74 USDH, half at each price: 0.376 + 0.368 and 0.373 + 0.364.
  it('is shared out over several orders the same way', async () => {
    const made = await Promise.all(RATES.map((rate) => desk(rate).seal(band({ in: 'quote', amount: '30000' }))));
    expect(made.map(({ preview }) => [preview.rungs!.map((one) => one.size), preview.value])).toEqual([
      [['0.365', '0.375'], '29965'],
      [['0.368', '0.376'], '29977.36'],
      [['0.364', '0.373'], '29993.22'],
    ]);
  });
});

describe('what a trade may lose', () => {
  // One BTC from 40,000 to 39,000 loses 1,000 and two fees of 0.055%: 22 and 21.45. 1,000 is 1,005.02 and 995.02 USDH: 0.963 and 0.953 BTC.
  // Catches: 0.958 BTC at 1.005, which loses $1,004.64 where $1,000 was typed.
  it('is at most the dollars that were typed', async () => {
    const made = await Promise.all(
      RATES.map((rate) => {
        const { x, seal } = desk(rate);
        x.alone('BTC-PERP', '10000');
        return seal(buy({ in: 'risk', amount: '1000' }));
      }),
    );
    expect(made.map(({ preview }) => preview.size)).toEqual(['0.958', '0.963', '0.953']);
    for (const { preview } of made) expect(cmp(preview.ifStop!, '-1000')).toBe(1);
  });

  // Catches: several orders sized for 1,000 USDH, which are $1,005.
  it('is at most that for several orders together', async () => {
    const coin = { '1': '1000', '0.995': '1005.025125628140703517', '1.005': '995.024875621890547263' };
    for (const rate of RATES) {
      const { preview } = await desk(rate).seal(band({ in: 'risk', amount: '1000' }));
      const counted = await desk('1').seal(band({ in: 'risk', amount: coin[rate] }));
      expect(preview.rungs!.map((one) => one.size)).toEqual(counted.preview.rungs!.map((one) => one.size));
      expect(preview.ifStop).toBe(mul(counted.preview.ifStop!, rate, 'floor'));
      expect(cmp(preview.ifStop!, '-1000')).toBe(1);
    }
  });
});

describe('the ticket before its review', () => {
  const size = { in: 'quote', amount: '10000' } as const;
  it.each(RATES)('says at %s what the review says', async (rate) => {
    const { tab, seal } = desk(rate);
    const { preview } = await seal(buy(size));
    const ticket = tab.preview(buy(size));
    for (const figure of ['size', 'value', 'margin', 'fee', 'ifStop', 'before', 'after'] as const)
      expect(ticket[figure], figure).toEqual(preview[figure]);
    // Catches: "Free after" a dash in such a market. A fifth of $10,000, $9,989.80 and $9,969.60 goes behind it.
    expect(ticket.after.free).toBe({ '1': '78000', '0.995': '77602.04', '1.005': '78406.08' }[rate]);
    expect(ticket.before.free).toBe({ '1': '80000', '0.995': '79600', '1.005': '80400' }[rate]);
    // the exchange's own figures stay in its coin, for what is counted beside them
    expect(tab.reckoned(buy(size)).before.free).toBe('80000');
  });

  // Catches: "Max" written in that coin and then sized in dollars, half a percent more than fits at 0.995.
  it.each(RATES)('"Max" at %s still fits once it stands there in dollars', async (rate) => {
    const { tab, seal } = desk(rate);
    await seal(buy(size));
    const most = tab.preview(buy({ in: 'free', amount: '1' }));
    const typed = noBetter(most.value!);
    const again = tab.preview(buy({ in: 'quote', amount: typed }));
    expect(again.problems.filter((one) => one.weight === 'stops')).toEqual([]);
    expect(cmp(again.value!, typed)).toBeLessThanOrEqual(0);
    // at most one step less than the most
    expect(cmp(again.size!, mul(most.size!, '0.999', 'floor'))).toBe(1);
  });

  // The smallest order of 0.001 BTC loses 1.04345 USDH at that stop: $1.0382 and $1.0487, and a cent is never cut off what it needs.
  it('asks for the least loss in dollars', async () => {
    const words = async (rate: Dec) => {
      const { tab, seal } = desk(rate);
      await seal(buy(size));
      return tab.preview(buy({ in: 'risk', amount: '0.5' })).problems.map((one) => one.words);
    };
    expect(await words('0.995')).toContain('Enter at least $1.04 to cover the smallest order at this stop.');
    expect(await words('1.005')).toContain('Enter at least $1.05 to cover the smallest order at this stop.');
  });
});

describe('at no known rate', () => {
  it.each([
    ['dollars', buy({ in: 'quote', amount: '10000' })],
    ['a risk', buy({ in: 'risk', amount: '1000' })],
    ['dollars over several orders', band({ in: 'quote', amount: '30000' })],
  ])('%s are refused in words, before the review and in it', async (_, draft) => {
    const { tab, seal } = desk(null);
    const words = "What USDH is worth in dollars isn't known right now. Set the size in BTC.";
    expect(await tab.review(draft)).toMatchObject({ refused: 'next.dollar_unread', words });
    await seal(buy({ in: 'base', amount: '0.1' }));
    expect(tab.preview(draft)).toMatchObject({ size: null, value: null });
    expect(tab.preview(draft).problems.map((one) => one.words)).toContain(words);
  });
});

/** A long of 0.1 BTC from 50,000 with 1,000 USDH of its own, 80,000 free. The exchange wants 500 kept in it, so 500 can come out. */
describe('margin put into one trade or taken out of it', () => {
  const margin = (change: 'add' | 'take', amount: Dec, most?: true): Draft => ({
    do: 'margin',
    market: 'BTC-PERP',
    change,
    amount,
    ...(most ? { most } : {}),
  });
  const held = (rate: Dec | null) => {
    const at = desk(rate);
    at.x.place({ symbol: 'BTC-PERP', side: 'buy', price: '50000', amount: '0.1' });
    at.x.priceTo('BTC-PERP', '50000');
    at.x.alone('BTC-PERP', '1000');
    return at;
  };

  // 500.25 is 502.76381909… USDH at 0.995 and 497.76119402… at 1.005, and the exchange counts millionths. Catches: 500.25 USDH sent, $502.75 at 1.005.
  it.each([
    ['1', '500.25', '1000', '1500.25'],
    ['0.995', '502.763819', '995', '1495.249999905'],
    ['1.005', '497.761194', '1005', '1505.24999997'],
  ] as const)('is turned into the coin once at %s, and never comes to more than was typed', async (rate, goes, before, after) => {
    const { x, tab, seal } = held(rate);
    const made = await seal(margin('add', '500.25'));
    expect(made.draft).toMatchObject({ amount: '500.25' });
    expect(made.preview.ownMargin).toMatchObject({ before: { margin: before }, after: { margin: after } });
    expect(tab.preview(margin('add', '500.25')).ownMargin).toEqual(made.preview.ownMargin);
    expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
    expect(x.margin('BTC-PERP').changes).toEqual([goes]);
  });

  // Catches: a limit of 500 beside an amount that is typed in dollars, or a most that the exchange then turns down.
  it.each([
    ['0.995', '497.5', '497.50', '79,600.00'],
    ['1.005', '502.5', '502.50', '80,400.00'],
  ] as const)('has its limits in dollars at %s, and the most is what comes out', async (rate, most, said, free) => {
    const { x, tab, seal } = held(rate);
    const made = await seal(margin('take', most, true));
    expect(made.preview.ownMargin).toMatchObject({ most, keeps: most });
    const no = async (draft: Draft) => {
      const sealed = await tab.review(draft);
      return 'refused' in sealed ? sealed.words : 'reviewed';
    };
    expect(await no(margin('take', '503'))).toBe(`At most $${said} can come out: the exchange wants $${said} kept in this trade.`);
    expect(await no(margin('add', '90000'))).toBe(`You have $${free} free.`);
    expect(await tab.send(made)).toMatchObject({ result: 'accepted', took: most });
    expect(x.margin('BTC-PERP').changes).toEqual(['-500']);
  });

  // Catches: the line on the chart asking for an amount in the coin, so that the exchange closes the trade earlier than where the hand put it.
  it.each(RATES)('follows the line on the chart at %s: in dollars, and no earlier than there', async (rate) => {
    const { tab, seal } = held(rate);
    await seal(margin('add', '1'));
    const asks = tab.marginFor('BTC-PERP', '38000')!;
    expect(asks.change).toBe('add');
    const then = tab.preview(margin('add', asks.amount)).liquidation.after!;
    expect(cmp(then, '38001')).toBe(-1);
    expect(cmp(then, '37998')).toBe(1);
  });

  it('is refused in words at no known rate, before the review and in it', async () => {
    const { x, tab, seal, rateTo } = held('0.995');
    const made = await seal(margin('add', '500'));
    rateTo(null);
    const words = "What USDH is worth in dollars isn't known right now, so this margin can't be changed yet.";
    expect(await tab.review(margin('add', '500'))).toMatchObject({ refused: 'next.dollar_unread', words });
    expect(tab.preview(margin('add', '500')).problems.map((one) => one.words)).toEqual([words]);
    expect(tab.preview(margin('add', '500')).ownMargin).toBeUndefined();
    expect(await tab.send(made)).toMatchObject({ result: 'refused' });
    expect(x.margin('BTC-PERP').changes).toEqual([]);
  });

  it('does not go at a coin that became dearer since its review', async () => {
    const { x, tab, seal, rateTo } = held('0.995');
    const made = await seal(margin('add', '500'));
    rateTo('0.9965');
    expect(await tab.send(made)).toMatchObject({ result: 'refused', code: 'next.dollar_moved' });
    expect(x.margin('BTC-PERP').changes).toEqual([]);
  });
});

// 0.2 BTC at 49,000 is 9,800 USDH: $9,751 at 0.995 and $9,849 at 1.005. Catches: the largest order of one press counted in the coin.
describe('the largest order of one press', () => {
  it.each([
    ['0.995', '9751', 'accepted', '9800'],
    ['0.995', '9750', 'refused', null],
    ['1.005', '9849', 'accepted', '9800'],
    ['1.005', '9848', 'refused', null],
    [null, '10000', 'refused', null],
  ] as const)('is dollars at %s: one of $%s is %s', async (rate, most, result, told) => {
    const { x, tab, seal, rateTo } = desk('1');
    rateTo(rate);
    const made = await seal(buy({ in: 'base', amount: '0.2' }, { price: '49000', stop: 'none' }));
    const yes = { market: false, most };
    const quote = { is: 'known' as const, at: 0, value: { bid: '49999', ask: '50001' } };
    const why = reviewedFirst({ draft: made.draft, preview: made.preview, side: 'buy', quote, now: 0, sets: false, yes });
    expect(why).toBe(result === 'accepted' ? null : 'worth');
    const underway = { stop: new AbortController().signal, left: () => {}, atOnce: yes };
    expect(await tab.send(made, undefined, undefined, underway)).toMatchObject({ result });
    expect(x.state.atOnce).toEqual(told ? [{ amount: '0.2', price: '49000', most: told }] : []);
  });
});

describe('between the review and the order', () => {
  it.each([
    ['a little dearer', '0.9955', 'accepted'],
    ['cheaper', '0.98', 'accepted'],
    ['dearer by more than a thousandth', '0.9965', 'refused'],
    ['unknown', null, 'refused'],
  ] as const)('the coin is %s', async (_, then, result) => {
    const { x, tab, seal, rateTo } = desk('0.995');
    const sealed = await seal(buy({ in: 'quote', amount: '10000' }));
    rateTo(then);
    expect(await tab.send(sealed)).toMatchObject({ result, ...(result === 'refused' ? { code: 'next.dollar_moved' } : {}) });
    expect(
      x
        .resting('BTC-PERP')
        .filter((one) => !one.reduceOnly)
        .map((one) => one.amount),
    ).toEqual(result === 'refused' ? [] : ['0.251']);
  });

  it('a size in the coin itself goes at any rate', async () => {
    const { tab, seal, rateTo } = desk('0.995');
    const sealed = await seal(buy({ in: 'base', amount: '0.1' }));
    rateTo(null);
    expect(await tab.send(sealed)).toMatchObject({ result: 'accepted' });
  });
});

// Catches: 4,000 USDH of an order that waits said as $4,000 in an account with one balance for everything (#21925).
describe('orders that wait to open a trade in such a market, with one balance for everything', () => {
  const NOW = Date.UTC(2026, 11, 26, 9);
  const known = <T>(value: T) => ({ is: 'known' as const, at: NOW, value });
  const waits: Order = {
    id: 'o1',
    market: 'flx:OIL-PERP',
    side: 'buy',
    kind: 'limit',
    size: '40',
    filled: '0',
    price: '100',
    trigger: null,
    closesOnly: false,
    dollar: 'USDH',
    at: NOW,
  };
  const line = (rates: Record<string, Dec | null> | undefined, orders: readonly Order[]) =>
    leave({
      now: NOW,
      mode: 'test',
      account: known({ equity: '1000', free: '900', withdrawable: '900', marginUsed: '0', openProfit: '0', ...(rates ? { rates } : {}) }),
      positions: known([]),
      orders: known(orders),
      markets: known([]),
      quotes: known({}),
      dangers: known([]),
      walk: known({ is: 'not yet', line: '', words: '', fix: { do: 'cancel', orders: 'all' } }),
    });

  it('counts them in dollars, beside one in USDC', () => {
    const usdc: Order = { ...waits, id: 'o2', market: 'BTC-PERP', size: '1', dollar: undefined };
    const words = (at: Dec) => line({ USDH: at }, [waits, usdc])?.words;
    expect(words('0.995')).toBe('Orders waiting on your account put $4,080 at stake while you’re away.');
    expect(words('1.005')).toBe('Orders waiting on your account put $4,120 at stake while you’re away.');
  });
  it('has no sum at no known rate', () => {
    for (const rates of [undefined, { USDH: null }]) expect(line(rates, [waits])).toMatchObject({ stake: '0', unread: true });
  });
});
