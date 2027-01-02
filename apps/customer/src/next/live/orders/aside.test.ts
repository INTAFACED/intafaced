import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { dec, str } from './amounts';
import { asideShown, bareMargin, belowZero, freed, setAside, type Held } from './aside';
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
  // Its 80,000 of shared money isn't the sum counted here, so it says no place where a trade would be closed.
  x.state.tiers = false;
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

  // Catches: a margin reckoned at the worst price an order may reach, and a fee taken off for an order that hasn't paid one.
  it('when a trade opens at once, and when it waits for its price', async () => {
    const { x, tab } = counting();
    const { preview } = await agrees(x, tab, open(BTC, 'long', '0.4', '48000'), ['0', '4000']);
    // Bought at 50,001 while it stands at 50,000: 0.40, and 5.5 in 10,000 of 20,000.40.
    expect(preview.after).toMatchObject({ equity: '99988.59978', free: '95988.59978' });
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

// Catches: money added to the zero that an exchange says while more margin is kept than there is, so a review promises what never comes (seen on the
// beta, 27 Dec 2026). Each figure is an exact string either way, and every other test here has something free.
describe('what a review says is free after it is what the exchange then says is free', () => {
  /** Nearly all of the account stands behind one long, and its price fell: more is kept than the account is worth. */
  async function short(over: Partial<Exchange['state']> = {}, beside?: Draft) {
    const { x, tab } = counting();
    Object.assign(x.state, { follows: true }, over);
    await press(tab, waits(SOL, '10', '95', '90'));
    await press(tab, waits(ETH, '1', '2900', '2800'));
    await press(tab, open(BTC, 'long', '9.6', '40000'));
    if (beside) await press(tab, beside);
    x.priceTo(BTC, '49000');
    return { x, tab };
  }
  const freeNow = (x: Exchange) => (x.free().startsWith('-') ? '0' : x.free());
  async function tells(x: Exchange, tab: Orders, draft: Draft): Promise<string | null> {
    const made = await reviewed(tab, draft);
    expect(made.preview.before.free, 'before').toBe(freeNow(x));
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(made.preview.after.free, 'after').toBe(freeNow(x));
    return made.preview.after.free;
  }
  const close = { do: 'close', market: BTC, kind: 'market' } as const;

  it.each([{ practice: true }, { practice: false }])('when a losing trade closes that needed more than there was: %o', async (over) => {
    const { x, tab } = await short(over);
    expect(Number(x.free())).toBeLessThan(-1000);
    // What a small part sets free only fills what was short.
    expect(await tells(x, tab, { ...close, share: '0.05' })).toBe('0');
    expect(Number(await tells(x, tab, { ...close, share: '0.5' }))).toBeGreaterThan(40_000);
  });

  it('when all of it closes, and its waiting orders go with it', async () => {
    const { x, tab } = await short();
    await tells(x, tab, { ...close, share: '1', orders: 'cancel' });
  });

  it.each(['1', '0.5', '0.02'])('when everything closes, or a share of each: %s', async (share) => {
    const { x, tab } = await short({}, open(ETH, 'long', '0.5', '2000'));
    x.priceTo(ETH, '2950');
    expect(Number(x.free())).toBeLessThan(-1000);
    await tells(x, tab, { do: 'close all', share });
  });

  it('when orders are cancelled, one, or all of them in two markets', async () => {
    const { x, tab } = await short();
    expect(await tells(x, tab, { do: 'cancel', orders: 'all', market: SOL })).toBe('0');
    // Little is short now, and what the other order kept is more than that.
    x.priceTo(BTC, '49900');
    x.state.late = '0';
    await tells(x, tab, { do: 'cancel', orders: 'all' });
    const again = await short();
    expect(await tells(again.x, again.tab, { do: 'cancel', orders: 'all' })).toBe('0');
  });

  it('when a trade is turned around: the new one never counts on what isn’t there', async () => {
    const { x, tab } = await short();
    const made = await running(tab.review({ do: 'flip', market: BTC }));
    if (!('refused' in made)) throw new Error('it was let through');
    // Closing sets its margin free, and what was short comes off that. The same size again needs at least that much more.
    expect(made.refused).toBe('next.margin_short');
    expect(Number(/You need ([\d,.]+) USDC more/.exec(made.words)![1]!.replaceAll(',', ''))).toBeGreaterThan(-Number(x.free()));
  });

  it('when an order would move while more is kept than there is: nothing is cancelled for a new one that the exchange refuses', async () => {
    const { x, tab } = await short();
    const id = x.resting(SOL).find((o) => !o.trigger)!.venueClientOrderId!;
    expect(await running(tab.review({ do: 'change order', orderId: id, price: '94' }))).toMatchObject({ refused: 'next.margin_short' });
  });

  it('when a trade has its own margin', async () => {
    const { x, tab } = await short({ practice: true }, open(ETH, 'long', '1', '2000'));
    x.alone(ETH, '700');
    x.priceTo(ETH, '2950');
    expect(Number(x.free())).toBeLessThan(-1000);
    const taken = await reviewed(tab, { do: 'margin', market: ETH, change: 'take', amount: '100' });
    expect([taken.preview.after.free, taken.preview.ownMargin!.after!.free]).toEqual(['0', '0']);
    expect(await tells(x, tab, { do: 'close', market: ETH, share: '1', kind: 'market', orders: 'cancel' })).toBe('0');
    await tells(x, tab, { ...close, share: '1' });
  });
});

describe('how far below zero it is where an exchange says that nothing is free', () => {
  const trade = (over: Partial<VenuePosition>) =>
    ({
      symbol: BTC,
      side: 'long',
      size: '1',
      margin: '1200',
      unrealisedPnl: '-300',
      marginMode: 'cross',
      leverageBps: 50_000,
      ...over,
    }) as VenuePosition;
  const account = (positions: readonly VenuePosition[], over: object = {}, practice?: true): Held => {
    const summary = { asset: 'USDC', equity: '1000', free: '0', usedMargin: '1200', ...over } as Held['summary'];
    return { summary, orders: [], positions, status: { venue: practice ? { practice } : {} } };
  };
  it('is said only where the account’s own figures tell it', () => {
    const shared = [trade({})];
    expect(belowZero(account(shared), BTC, true)).toBe(dec('-200'));
    expect(belowZero(account(shared, {}, true), BTC, false)).toBe(dec('-200'));
    // A trade with its own margin: the practice exchange counts its loss beside that margin, the other one in it.
    const alone = [trade({ marginMode: 'isolated' })];
    expect(belowZero(account(alone, { equity: '800' }, true), BTC, false)).toBe(dec('-100'));
    expect(belowZero(account(alone), BTC, false)).toBe(dec('-200'));
    // Above ten times something more is kept back, and only an order that shares the margin gets it back.
    const high = [trade({ leverageBps: 200_000 })];
    expect([belowZero(account(high), BTC, true), belowZero(account(high), BTC, false)]).toEqual([dec('-200'), null]);
    // The exchange keeps more, or less, in one market than its figures say.
    expect(belowZero(account(shared, { heldAt: [{ symbol: ETH, heldMore: '5' }] }), BTC, true)).toBeNull();
    // Another list of markets has money of its own, unless all of it is one balance.
    expect(belowZero(account(shared), 'xyz:X-PERP', true)).toBeNull();
    expect(belowZero(account(shared, { whole: { known: true, value: '1000' } }), 'xyz:X-PERP', true)).toBe(dec('-200'));
    // By these figures something is free, and the exchange says nothing is: it keeps what they don't show.
    expect(belowZero(account(shared, { usedMargin: '900' }), BTC, true)).toBeNull();
    expect(belowZero(account(shared, { usedMargin: '1000' }), BTC, true)).toBe(0n);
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
    return { summary, orders: [], positions, status: { venue: {} } };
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

// Catches: the review of the next order, or of the close, whose "now" doesn't come to the account's worth, because the practice exchange says the margin of
// such a trade without what the trade stands at.
describe('beside a trade with its own margin, free and set aside come to what the account is worth', () => {
  const sums = ({ equity, free, marginUsed }: Reviewed['preview']['before']) => [Number(free) + Number(marginUsed), Number(equity)];
  it.each(['49000', '51000'])('now and after each review, with the price at %s', async (price) => {
    const { x, tab } = counting();
    Object.assign(x.state, { follows: true, practice: true });
    await press(tab, open(BTC, 'long', '0.4', '40000'));
    x.alone(BTC, '4000');
    x.priceTo(BTC, price);
    const drafts: readonly Draft[] = [
      open(ETH, 'long', '1', '2000'),
      { do: 'close', market: BTC, share: '0.5', kind: 'market' },
      { do: 'close', market: BTC, share: '1', kind: 'market' },
    ];
    for (const draft of drafts) {
      const { before, after } = (await reviewed(tab, draft)).preview;
      for (const [parts, whole] of [sums(before), sums(after)]) expect(parts).toBeCloseTo(whole!, 9);
    }
  });

  it('also where the trades were read a moment after the account', () => {
    const one = { symbol: BTC, side: 'long', size: '1', margin: '100', unrealisedPnl: '-30.2', marginMode: 'isolated' } as VenuePosition;
    const held = (free: string, practice: boolean): Held => ({
      summary: { asset: 'USDC', equity: '1000', free, usedMargin: '100' } as Held['summary'],
      orders: [],
      positions: [one],
      status: { venue: practice ? { practice } : {} },
    });
    expect(setAside(held('930', true))).toBe('70');
    // Nothing is free: how much more is needed than there is stands in the trades alone.
    expect(setAside(held('0', true))).toBe('69.8');
    expect(setAside(held('900', false))).toBe('100');
  });
});

// Catches: "Set aside $974,003" where the exchange holds $960,670 for an order from before the market's highest leverage was lowered, and $5,000 of an
// account that is worth $100 because its orders ask for that much (59 of 1,064 accounts, 1 January 2027).
describe('what orders ask for is never more than the exchange holds', () => {
  const rests = (id: string, amount: string) =>
    ({
      venueOrderId: id,
      symbol: BTC,
      side: 'buy',
      amount,
      remaining: amount,
      price: '100',
      locked: str(dec(amount)! * 20n),
      lockedAsset: 'USDC',
      reduceOnly: false,
      trigger: null,
    }) as VenueOrder;
  const held = (equity: string, free: string, orders: readonly VenueOrder[], usedMargin = '0'): Held => ({
    summary: { asset: 'USDC', equity, free, usedMargin } as Held['summary'],
    orders,
    positions: [],
    status: { venue: {} },
  });
  const [small, large] = [rests('1', '50'), rests('2', '200')];
  it('with nothing free it is all there is', () => {
    const all = held('100', '0', [small, large]);
    expect(setAside(all)).toBe('100');
    // the margin of open trades can be more than there is, and is said
    expect(setAside(held('100', '0', [small], '150'))).toBe('150');
    expect(str(freed([large], all)!)).toBe('4000');
  });
  // Catches: $13,256.55 set aside where the exchange holds $39,741.47, for an exit of 4,000 after all but 919 of them were closed.
  it('an exit sent for more than twice what is open now holds margin too', () => {
    const trade = {
      symbol: BTC,
      side: 'short',
      size: '919.03',
      markPrice: '142.78',
      margin: '13121.91034',
      marginMode: 'cross',
      leverageBps: 100_000,
    };
    const exit = { ...rests('4', '4000'), remaining: '919.03', price: '136', locked: '0', reduceOnly: true };
    const all = (heldMore: string | null, orders = [exit]): Held => {
      const now = held('97448', '57288', orders, '13121.91034');
      // What a new order on the other side may use says nothing of it, and comes first here.
      const beside = { symbol: BTC, heldMore: '-26768.44', side: 'sell' as const };
      const summary = { ...now.summary!, heldAt: [beside, { symbol: BTC, heldMore, side: 'buy' as const }] };
      return { ...now, summary, positions: [trade as VenuePosition] };
    };
    // 54,400 for all it was sent with, less the position twice, less 1,387.735 that only a new order needs
    expect(setAside(all('1387.73494'))).toBe('39890.35472');
    expect(setAside(all(null))).toBeNull();
    expect(setAside(all('0', [{ ...exit, amount: '1838' }]))).toBe('13121.91034');
  });
  it('with something free the account shows the rest', () => {
    const all = held('3000', '1400', [small, rests('3', '40')]);
    expect([asideShown(all), setAside(all)]).toEqual(['1600', '1800']);
    expect(asideShown(held('3000', '1200', [small, rests('3', '40')]))).toBe('1800');
    expect(asideShown(held('3000', '0', [], '3500'))).toBe('3500');
  });
  // Catches: $458,208.01 set aside where the exchange holds $458,200.24, and "not known" beside orders that go past an open trade.
  it('where the exchange says what the orders hold, that is the sum', () => {
    const sums = held('3000', '1400', [small, { ...rests('3', '2'), symbol: COIN }], '100');
    const said = (ordersHold?: string): Held => ({ ...sums, summary: { ...sums.summary!, ...(ordersHold ? { ordersHold } : {}) } });
    expect([asideShown(said('992.25')), asideShown(said())]).toEqual(['1132.25', '1140']);
    const unsaid = said('992.25');
    const past = { ...rests('4', '9'), side: 'sell' as const };
    const trade = { symbol: BTC, side: 'long', size: '1', leverageBps: 50_000 } as VenuePosition;
    const beyond = { ...unsaid, orders: [past], positions: [trade] };
    expect([setAside(beyond), asideShown(beyond)]).toEqual([null, '1092.25']);
  });
  it('and where it doesn’t say what an order may use, what may leave is not held', () => {
    const sums = held('3000', '1400', [
      { ...small, symbol: 'xyz:GOLD-PERP' },
      { ...rests('3', '40'), symbol: 'xyz:GOLD-PERP' },
    ]);
    const unsaid = (more: object): Held => ({ ...sums, summary: { ...sums.summary!, free: null, withdrawable: '1400', ...more } });
    expect([asideShown(unsaid({})), asideShown(unsaid({ part: 'xyz' }))]).toEqual(['1600', '1800']);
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
