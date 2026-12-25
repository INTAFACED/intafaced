import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { VenuePosition } from '../../../features/trade/venue-api';
import { dec } from './amounts';
import { bareMargin, type Held } from './aside';
import type { Orders } from './engine';
import { exchange, type Exchange } from './exchange.testkit';

const [BTC, ETH, SOL, COIN] = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'SOL-USDC'] as const;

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
async function press(tab: Orders, draft: Draft): Promise<Outcome> {
  const answer = await running(tab.send(await reviewed(tab, draft)));
  await vi.advanceTimersByTimeAsync(1_000);
  return answer;
}
const open = (market: string, side: 'long' | 'short', amount: string, stop: string, over = {}): Draft =>
  ({ do: 'open', market, side, size: { in: 'base', amount }, kind: 'market', stop, target: 'none', ...over }) as Draft;
const waits = (market: string, amount: string, price: string, stop: string): Draft =>
  open(market, 'long', amount, stop, { kind: 'limit', price });
function counting() {
  const x = exchange();
  x.state.counts = true;
  return { x, tab: x.tab() };
}
/** Reads the review, compares it with the exchange, sends it, and compares again. */
async function agrees(x: Exchange, tab: Orders, draft: Draft, [was, is]: readonly [string, string]): Promise<Reviewed> {
  const made = await reviewed(tab, draft);
  expect([made.preview.before.marginUsed, x.aside()], 'before').toEqual([was, was]);
  expect(made.preview.after.marginUsed, 'after, in the review').toBe(is);
  expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(x.aside(), 'after, at the exchange').toBe(is);
  return made;
}

describe('what a review says is set aside is what the exchange has set aside', () => {
  // Catches: "Set aside $0.00 → $0.00" over an order that kept $13.50.
  it('when one order that waits is cancelled, and nothing is open', async () => {
    const { x, tab } = counting();
    await press(tab, waits(SOL, '2', '90', '80'));
    const { preview } = await agrees(x, tab, { do: 'cancel', orders: 'all', market: SOL }, ['36', '0']);
    expect([preview.before.free, preview.after.free]).toEqual(['99964', '100000']);
  });

  it('when several are cancelled at once, in one market and in two', async () => {
    const { x, tab } = counting();
    for (const price of ['95', '92', '90']) await press(tab, waits(SOL, '1', price, '80'));
    await press(tab, waits(BTC, '0.1', '48000', '45000'));
    // 19, 18.40 and 18 in SOL, and 960 in BTC.
    const { preview } = await agrees(x, tab, { do: 'cancel', orders: 'all', market: SOL }, ['1015.4', '960']);
    expect([preview.before.free, preview.after.free]).toEqual(['98984.6', '99040']);
    await press(tab, waits(SOL, '1', '95', '80'));
    const both = await agrees(x, tab, { do: 'cancel', orders: 'all' }, ['979', '0']);
    expect(both.preview.after.free).toBe('100000');
  });

  it('when a stop moves or goes while another order waits', async () => {
    const { x, tab } = counting();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    await press(tab, waits(SOL, '10', '95', '90'));
    // 4,000 behind the trade and 190 for the order.
    await agrees(x, tab, { do: 'protect', market: BTC, stop: '49000', target: 'keep' }, ['4190', '4190']);
    await agrees(x, tab, { do: 'protect', market: BTC, stop: 'none', target: 'keep' }, ['4190', '4190']);
  });

  it('when a trade closes, whole or in part, and orders wait here and elsewhere', async () => {
    const { x, tab } = counting();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    await press(tab, waits(BTC, '0.1', '47000', '45000'));
    await press(tab, waits(SOL, '10', '95', '90'));
    const close = { do: 'close', market: BTC, kind: 'market' } as const;
    await agrees(x, tab, { ...close, share: '0.5' }, ['5130', '3130']);
    await agrees(x, tab, { ...close, share: '1', orders: 'cancel' }, ['3130', '190']);
  });

  it('when everything closes, and an order in another market stays', async () => {
    const { x, tab } = counting();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    await press(tab, open(ETH, 'short', '2', '3200'));
    await press(tab, waits(SOL, '10', '95', '90'));
    await agrees(x, tab, { do: 'close all' }, ['5390', '190']);
  });

  // A margin follows its price: read a moment later it is a little more, and the review said "–" or a cent that nothing kept.
  it('when the price moved between two reads of the last trade that is open', async () => {
    const { x, tab } = counting();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    await press(tab, waits(SOL, '10', '95', '90'));
    x.state.late = '-0.02';
    const { preview } = await reviewed(tab, { do: 'close', market: BTC, share: '1', kind: 'market' });
    expect([preview.before.marginUsed, preview.after.marginUsed]).toEqual(['4189.98', '190']);
  });

  it('when an order only makes a trade smaller: it keeps nothing, waiting or cancelled', async () => {
    const { x, tab } = counting();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    await agrees(x, tab, { do: 'close', market: BTC, share: '0.5', kind: 'limit', price: '52000' }, ['4000', '4000']);
    const id = x.resting(BTC).find((o) => !o.trigger)!.venueClientOrderId!;
    await agrees(x, tab, { do: 'cancel', orders: [id], market: BTC }, ['4000', '4000']);
  });

  // Catches: an opening preview whose Margin + Fee doesn't match Available after, or a fee taken off a waiting order before it fills.
  it('when a trade opens at once, and when it waits for its price', async () => {
    const { x, tab } = counting();
    const made = await reviewed(tab, open(BTC, 'long', '0.4', '48000'));
    // Preview uses the same worst price (50,251) across margin (4,020.08), fee (5.5 bps = 11.05522), and after.free (95,968.86478).
    expect(made.preview.before.marginUsed).toBe('0');
    expect(made.preview.after).toMatchObject({ marginUsed: '4020.08', equity: '99988.94478', free: '95968.86478' });
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
    await vi.advanceTimersByTimeAsync(1_000);
    // Filled at 50,001 while mark is 50,000: exchange sets aside 4,000.
    expect(x.aside()).toBe('4000');
    const waiting = await agrees(x, tab, waits(SOL, '10', '95', '90'), ['4000', '4190']);
    expect(waiting.preview.after).toMatchObject({ equity: '100000', free: '95810' });
  });

  it('when an order gets another price', async () => {
    const { x, tab } = counting();
    await press(tab, waits(SOL, '10', '95', '80'));
    await press(tab, waits(BTC, '0.1', '48000', '45000'));
    const id = x.resting(SOL).find((o) => !o.trigger)!.venueClientOrderId!;
    await agrees(x, tab, { do: 'change order', orderId: id, price: '90' }, ['1150', '1140']);
    await agrees(x, tab, { do: 'move orders', market: BTC, by: { in: 'price', amount: '-1000' } }, ['1140', '1120']);
  });

  it('when a coin is bought or sold at a price: a purchase keeps dollars, and a sale only the coin', async () => {
    const { x, tab } = counting();
    await press(tab, waits(BTC, '0.1', '48000', '45000'));
    const coin = (side: 'long' | 'short', amount: string, price: string): Draft =>
      open(COIN, side, amount, 'none', { kind: 'limit', price });
    await agrees(x, tab, coin('long', '2', '90'), ['960', '1140']);
    await agrees(x, tab, { do: 'close', market: COIN, share: '0.5', kind: 'limit', price: '110' }, ['1140', '1140']);
    await agrees(x, tab, { do: 'cancel', orders: 'all', market: COIN }, ['1140', '960']);
  });
});

describe('a trade with its own margin', () => {
  const position = (symbol: string, margin: string, unrealisedPnl: string) =>
    ({ symbol, side: 'long', size: '1', margin, unrealisedPnl, marginMode: 'isolated' }) as VenuePosition;
  /** An account worth 1,000 with these trades, where the exchange counts what they stand at in their margin, or beside it. */
  const account = (positions: readonly VenuePosition[], beside: boolean): Held => {
    const sum = (key: 'margin' | 'unrealisedPnl') => positions.reduce((all, one) => all + Number(one[key]), 0);
    const free = 1000 - sum('margin') - (beside ? sum('unrealisedPnl') : 0);
    const summary = { asset: 'USDC', equity: '1000', free: `${free}`, usedMargin: `${sum('margin')}` } as Held['summary'];
    return { summary, orders: [], positions };
  };
  // Catches: somebody with a loss told of more to use than there is.
  it('is told from its result by the account’s own figures, on either kind of exchange', () => {
    const [lost, won] = [position(BTC, '100', '-30'), position(ETH, '50', '8')];
    for (const trades of [[lost], [lost, won]]) {
      expect(bareMargin(lost, account(trades, true))).toBe(dec('100'));
      expect(bareMargin(lost, account(trades, false))).toBe(dec('130'));
    }
    // What the two made cancels out, so the account's figures are the same either way.
    const even = [lost, position(ETH, '50', '30')];
    expect(bareMargin(lost, account(even, true))).toBeNull();
    // A result of nothing is in it or not: that is the same.
    expect(bareMargin(position(SOL, '20', '0'), account(even, true))).toBe(dec('20'));
  });
});

describe('what the exchange doesn’t say is never said as a sum', () => {
  it('when an order has to keep dollars and names none', async () => {
    const { x, tab } = counting();
    await press(tab, waits(SOL, '10', '95', '90'));
    await press(tab, waits(BTC, '0.1', '48000', '45000'));
    const order = x.resting(SOL).find((o) => !o.trigger)!;
    x.orders.set(order.venueClientOrderId!, { ...order, locked: '0' });
    const { preview } = await reviewed(tab, { do: 'cancel', orders: 'all', market: BTC });
    expect([preview.before.marginUsed, preview.after.marginUsed]).toEqual([null, null]);
  });

  // An exchange may be read order by order, as if none of them closed anything.
  it('when orders go against a trade and each says a margin as if it opened one', async () => {
    const { x, tab } = counting();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    const sells = (amount: string) => x.place({ symbol: BTC, side: 'sell', type: 'limit', price: '55000', amount, reduceOnly: false });
    const says = (locked: (amount: string) => string) => {
      for (const o of x.resting(BTC).filter((one) => !one.trigger)) x.orders.set(o.venueClientOrderId!, { ...o, locked: locked(o.amount) });
    };
    const full = (amount: string) => `${Number(amount) * 11000}`;
    const stop = { do: 'protect', market: BTC, stop: '49000', target: 'keep' } as const;
    sells('0.3');
    says(full);
    // It only closes a part of the 0.4, so it keeps nothing, whatever is said of it.
    expect((await reviewed(tab, stop)).preview.before.marginUsed).toBe('4000');
    sells('0.2');
    says(full);
    expect((await reviewed(tab, stop)).preview.before.marginUsed).toBeNull();
    // The other kind of exchange: the first closes 0.3, the second 0.1, and 0.1 of it needs its 1,100.
    says((amount) => (amount === '0.3' ? '0' : '1100'));
    expect((await reviewed(tab, stop)).preview.before.marginUsed).toBe('5100');
  });

  // The part of an order that closes a trade keeps nothing. Once that trade is gone the same order opens one, and needs its margin.
  it('when an order that stays would no longer close the trade', async () => {
    const { x, tab } = counting();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    x.place({ symbol: BTC, side: 'sell', type: 'limit', price: '55000', amount: '0.4', reduceOnly: false });
    const order = x.resting(BTC).find((o) => !o.trigger)!;
    x.orders.set(order.venueClientOrderId!, { ...order, locked: '0' });
    const close = { do: 'close', market: BTC, share: '1', kind: 'market' } as const;
    const { preview } = await reviewed(tab, close);
    expect([preview.before.marginUsed, preview.after.marginUsed, preview.after.free]).toEqual(['4000', null, null]);
    expect((await reviewed(tab, { ...close, orders: 'cancel' })).preview.after.marginUsed).toBe('0');
  });
});
