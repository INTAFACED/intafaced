import { beforeEach, expect, it, vi } from 'vitest';
import type { Draft, OverTime, Reviewed, Spread } from '../../plug';
import { reviewLine } from '../../base/exits';
import { cell, type Cell } from '../cell';
import { exchange, OWNER } from './exchange.testkit';
import { inPieces } from '../../base/spread';
import { afterClosing, besideStop, withoutStops, type Pieces } from './still-trades';

beforeEach(() => {
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  return () => vi.unstubAllGlobals();
});
const BTC = 'BTC-PERP';
const open: Draft = {
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: '0.4' },
  kind: 'market',
  stop: 'none',
  target: 'none',
};
const close = (share = '1'): Draft => ({ do: 'close', market: BTC, share, kind: 'market' });
const stop: Draft = { do: 'protect', market: BTC, stop: '48000', target: 'none' };
const all: Draft = { do: 'close all' };
const buys: OverTime = { id: '7', market: BTC, side: 'buy', size: '0.5', filled: '0.1825', closesOnly: false, ends: null, startsAt: null };

/** A long of 0.4 BTC, and the exchange works these off beside it. TEST figures. */
async function beside(pieces: Pieces, spreads?: Cell<readonly Spread[]>) {
  const x = exchange();
  x.state.spreads = !!spreads;
  const tab = x.tab({ ...(spreads ? { spreads } : {}), overTime: { shown: () => pieces, now: async () => pieces } });
  const said = async (draft: Draft): Promise<Reviewed> => {
    const now = await tab.review(draft);
    if ('refused' in now) throw new Error(now.words);
    return now;
  };
  await tab.send(await said(open));
  const about = async (draft: Draft) => {
    const now = await said(draft);
    const { preview, words } = now;
    const told = preview.problems.map((one) => one.words).join(' ');
    // What stands beside the figures is read in the full words too.
    for (const one of preview.problems) {
      expect(words).toContain(one.words);
      expect(reviewLine(now), 'said once on a screen that shows the warning too').not.toContain(one.words);
    }
    return told;
  };
  return { x, tab, said, about };
}

// Catches: a close that reads as the end of it while the exchange goes on buying, and another size than what is left.
it('says what still trades after a close, with what is left of it', async () => {
  const { about } = await beside([buys, { ...buys, id: '8', market: 'ETH-PERP', side: 'sell', size: '3', filled: '1' }]);
  expect(await about(close())).toBe('A TWAP still buys up to 0.3175 BTC, and can open a new long after this close.');
  expect(await about(close('0.5'))).toBe('A TWAP still buys up to 0.3175 BTC, and can add to your long.');
  const everything = await about(all);
  expect(everything).toContain('up to 0.3175 BTC, and can open a new long');
  expect(everything, 'a market where nothing is open yet').toContain('sells up to 2 ETH, and can open a new short');
});

// Catches: a TWAP nobody knows the progress of, left out of the warning or said with less than it can still trade.
it('counts all of it where nobody knows what has traded', async () => {
  const { about } = await beside([{ ...buys, filled: null }]);
  expect(await about(close())).toBe('A TWAP still buys up to 0.5 BTC, and can open a new long after this close.');
});

// Catches: a stop that is read as enough for a trade that is still growing, or a warning where nothing can be left without one.
it('says that a stop is for what is open now while more is bought', async () => {
  const grows = await beside([buys]);
  expect(await grows.about(stop)).toBe(
    'A TWAP still buys up to 0.3175 BTC, and can add to your long. This stop loss is for the 0.4 BTC open now.',
  );
  const less = await beside([{ ...buys, side: 'sell' }]);
  expect(await less.about(stop)).toBe('');
  expect(await less.about(close('0.5'))).toContain('can turn your long into a short');
});

it('says where they couldn’t be read, and nothing where there are none', async () => {
  const unread = await beside(null);
  for (const draft of [close(), stop, all])
    expect(await unread.about(draft)).toContain('TWAP orders couldn’t be read. One may still trade');
  const none = await beside([]);
  for (const draft of [close(), stop, all]) expect(await none.about(draft)).toBe('');
});

// Catches: a close or a stop that no longer goes out because something else still trades, or because that couldn't be read.
it('never stands in the way of a close or a stop', async () => {
  for (const pieces of [[buys], null]) {
    const { x, tab, said } = await beside(pieces);
    expect(await tab.send(await said(stop))).toMatchObject({ result: 'accepted' });
    expect(await tab.send(await said(close()))).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(x.took.at(-1)).toMatchObject({ market: BTC, side: 'sell', to: '0' });
  }
});

// Catches: each sell fits, yet together they can leave a short with no stop, even after only part of the long is closed.
it('compares all that can sell with what will still be open', async () => {
  const sell = { ...buys, side: 'sell', filled: '0.2' } as const;
  const pair = await beside([sell, { ...sell, id: '8' }]);
  expect(await pair.about(stop)).toContain(
    '2 TWAPs can sell up to 0.6 BTC together and can turn your long into a short. That one has no stop.',
  );
  expect(await pair.about(close())).toContain('sell up to 0.6 BTC together and can open a new short');
  const half = await beside([sell, { ...sell, id: '8' }].map((one) => ({ ...one, filled: '0.35' })));
  expect(await half.about(stop)).toBe('');
  expect(await half.about(close('0.5'))).toContain('sell up to 0.3 BTC together and can turn your long into a short');
});

// Catches: a reduce-only order opening a position in the sum, or an opposite buy netted against sells that can fill first.
it('allows reductions first, capped at the open size, and never nets other directions or markets', async () => {
  const one = { ...buys, filled: '0.3' },
    two = { ...one, id: '8' };
  const short = { side: 'short', size: '0.4' } as const;
  const words = (rows: OverTime[]) =>
    besideStop(rows, BTC, short)
      .map((x) => x.words)
      .join(' ');
  const reduce = { ...two, closesOnly: true, size: '2' };
  expect(words([one, two, { ...one, id: '9', filled: '0.5' }, { ...one, id: '10', market: 'other:BTC-PERP' }])).toBe('');
  expect(words([reduce, { ...reduce, id: '9' }])).toBe('');
  expect(afterClosing([reduce], BTC, null)).toEqual([]);
  expect(afterClosing([reduce, one], BTC, null).map((x) => x.words)).toEqual([
    'A TWAP still buys up to 0.2 BTC, and can open a new long after this close.',
  ]);
  expect(besideStop(undefined, BTC, short)).toEqual([]);
  expect(words([reduce, one])).toContain('buy up to 0.6 BTC');
  expect(words([one, reduce])).toContain('turn your short into a long');
  expect(words([one, { ...two, filled: '0.299999999999999999' }])).toContain('0.400000000000000001 BTC');
  const waiting = { ...two, startsAt: { above: false, price: '45000' }, filled: null };
  const mixed = words([one, waiting, { ...one, id: '9', side: 'sell' }]);
  for (const part of ['up to 0.7 BTC', 'below 45,000', 'turn your short into a long', 'add to your short']) expect(mixed).toContain(part);
});

// Catches: one reduce-only order said with all that is left of it, 0.02108 BTC, beside a long of 0.0021 that it can only bring to flat.
it('says the same most for one reduce-only order as for two that make up the same size', () => {
  const sell = { ...buys, side: 'sell', filled: null, closesOnly: true } as const;
  const long = { side: 'long', size: '0.0021' } as const;
  const words = (rows: OverTime[]) =>
    afterClosing(rows, BTC, long)
      .map((x) => x.words)
      .join(' ');
  expect(words([{ ...sell, size: '0.02108' }])).toBe('A TWAP still sells up to 0.0021 BTC, and makes your long smaller.');
  expect(words([1, 2].map((id) => ({ ...sell, id: `${id}`, size: '0.01054' })))).toBe(
    '2 TWAPs can sell up to 0.0021 BTC together and can make your long smaller.',
  );
  expect(words([{ ...sell, size: '0.001' }]), 'less than is open').toContain('sells up to 0.001 BTC');
  expect(words([{ ...sell, size: '0.02108', closesOnly: false }]), 'one that can turn it').toBe(
    'A TWAP still sells up to 0.02108 BTC, and can turn your long into a short.',
  );
});

// Catches: the fill reaches one read first. Equal figures from different reads don't prove that the position ends flat.
it('keeps a stop and a partial close honest whichever read catches up first', async () => {
  const { forReview } = await import('./over-time');
  const x = exchange();
  const sells = (filled: string) => [
    { ...buys, side: 'sell' as const, size: '0.25', filled },
    { ...buys, side: 'sell' as const, id: '8', size: '0.2', filled: '0' },
  ];
  let rows = sells('0');
  const shown = () => forReview({ is: 'known', at: Date.now(), value: rows });
  const now = vi.fn(async () => shown());
  const tab = x.tab({ overTime: { shown, now } });
  const review = async (draft: Draft) => {
    const result = await tab.review(draft);
    if ('refused' in result) throw new Error(result.words);
    return result;
  };
  await tab.send(await review(open));
  const split = 'position and TWAP fills were read separately';
  expect((await review(stop)).words).toContain('0.45 BTC together and can turn');
  rows = sells('0.05');
  const resting: Draft = { do: 'close', market: BTC, share: '1', price: '60000', kind: 'limit' };
  for (const draft of [stop, resting]) {
    const result = await review(draft);
    expect(result.words).toContain(split);
    expect(result.words).toContain('0.4 BTC together');
    expect(result.words).not.toContain('can turn');
    expect(result.words).toContain('We can’t tell whether a fill could leave you short');
    for (const preview of [tab.preview(draft), tab.previewAt(draft, BTC, '50000'), result.preview])
      expect(preview.problems).toContainEqual(expect.objectContaining({ weight: 'warns', words: expect.stringContaining(split) }));
  }
  x.place({ symbol: BTC, side: 'sell', type: 'market', price: '45000', amount: '0.05', timeInForce: 'IOC' });
  expect(x.held(BTC)).toBe('0.35');
  expect((await review(stop)).words).toContain('0.4 BTC together and can turn');
  // Position first this time. Don't claim that the previous fill figure still holds.
  x.place({ symbol: BTC, side: 'sell', type: 'market', price: '45000', amount: '0.05', timeInForce: 'IOC' });
  expect((await review(stop)).words).toContain('if both figures still hold');
  rows = sells('0.1');
  expect((await review(stop)).words).toContain('0.35 BTC together and can turn');
  rows = rows.map((one) => ({ ...one, size: '0.125', filled: '0.05' }));
  expect((await review(close('0.5'))).words).toContain(split);
  now.mockClear();
  expect((await review({ do: 'close all', share: '0.5' })).words).toContain(split);
  expect(now).toHaveBeenCalledTimes(1);
  expect(forReview({ is: 'old', at: 0, value: rows })).toBeNull();
  expect(
    besideStop(forReview({ is: 'known', at: 0, value: rows.map((one) => ({ ...one, closesOnly: true })) }), BTC, {
      side: 'long',
      size: '0.3',
    }),
  ).toEqual([]);
  x.state.reads = false;
  expect((await review(close('0.5'))).words).toContain(split);
  x.state.reads = true;
  for (const draft of [stop, close('0.5'), all]) {
    now.mockRejectedValueOnce(new Error('offline'));
    expect((await review(draft)).words).toContain('TWAP orders couldn’t be read');
  }
});

const spread = {
  id: '7',
  owner: OWNER,
  symbol: BTC,
  side: 'buy',
  totalQty: '0.5',
  filled: '0.182500000000000001',
  status: 'active',
} as Spread;
const running = (...value: Spread[]) => cell<readonly Spread[]>({ is: 'known', at: 1, value });

// Catches: the position's new stop appearing to cover future buys, or a partial exit promising to stop them.
it('shows the same unfilled spread beside a long in previews and reviews, and stops it only on a full market exit', async () => {
  const local = running(spread, { ...spread, owner: 'another' }, { ...spread, status: 'completed' }, { ...spread, filled: '0.5' });
  const { tab, said, about } = await beside([], local);
  const left = '0.317499999999999999 BTC';
  const limit: Draft = { do: 'close', market: BTC, share: '1', kind: 'limit', price: '60000' };
  for (const draft of [stop, close('0.5'), limit, close(), all]) {
    const result = await said(draft);
    for (const preview of [tab.preview(draft), result.preview, ...(draft === all ? [] : [tab.previewAt(draft, BTC, '50000')])]) {
      expect(preview.problems).toContainEqual(expect.objectContaining({ weight: 'warns', words: expect.stringContaining(left) }));
    }
    const words = await about(draft);
    expect(words.split(left)).toHaveLength(2);
    if (draft === all || (draft.do === 'close' && draft.kind === 'market' && draft.share === '1')) {
      expect(words).toContain('also stops your spread');
      expect(words).not.toContain('open a new long');
    } else {
      expect(words).toContain('can add to your long');
      expect(words).toContain('Your position and spread fills were read separately.');
    }
    if (draft === stop) expect(words).toContain('stop loss is for the 0.4 BTC open now');
  }
  const guarding: Draft = { do: 'protect all', stops: [{ market: BTC, stop: '48000' }] };
  expect(await about(guarding)).toContain(left);
  expect((await said({ do: 'flip', market: BTC })).words).toContain('also stops your spread');
  local.set({ is: 'known', at: 2, value: [{ ...spread, stop: '47000', paused: true }] });
  expect(await about(stop)).toContain('If it resumes');
  expect(await about(stop)).toContain('own stop at 47,000');
  local.set({ is: 'known', at: 3, value: [{ ...spread, status: 'cancelling' }] });
  expect(await about(close('0.5'))).toContain('A piece may still fill');
  expect(await about(close('0.5'))).not.toContain('can add');
});

// Catches: netting independent orders, losing one source when the other fails or closing a market where no position exists.
it('combines possible reversals, but only the exchange order can reopen a fully closed market', async () => {
  const sell = { ...spread, side: 'sell', status: 'sending', filled: '0.25' } as const;
  const local = running(sell, { ...spread, symbol: 'ETH-PERP', totalQty: '3', filled: '1' });
  const { about, said, tab } = await beside([{ ...buys, side: 'sell', filled: '0.3' }], local);
  const words = await about(stop);
  for (const text of ['0.45 BTC together', 'turn your long into a short', 'TWAP · up to 0.2 BTC', '0.25 BTC left', 'piece is pending'])
    expect(words).toContain(text);
  const whole = await about(all);
  for (const text of ['TWAP still sells up to 0.2 BTC', 'stops your spread', '2 ETH', 'open a new long']) expect(whole).toContain(text);
  expect(whole).not.toContain('0.45 BTC');
  for (const state of [{ is: 'old', at: 1, value: [sell] }, { is: 'unknown', why: 'TEST' }, { is: 'loading' }] as const) {
    local.set(state);
    const told = await about(close());
    expect(told).toContain('Spread orders');
    expect(told).toContain('TWAP still sells up to 0.2 BTC');
    expect(told).not.toContain('0.25 BTC');
  }
  expect(await tab.send(await said(close()))).toMatchObject({ result: 'accepted', filled: '0.4' });
  const missing = await beside(null, running(spread));
  expect(await missing.about(all)).toContain('stops your spread');
  expect(await missing.about(all)).toContain('TWAP orders couldn’t be read');
});

// Catches: a stop taken away as if nothing else changed, while the spread that was set with it ends with most of it unfilled (#22851).
it('says before a stop is removed that its spread ends, with how much is left, and keeps quiet about one that goes on', async () => {
  const local = running();
  const { x, tab, said, about } = await beside([], local);
  const left = 'This also stops your spread with 0.317499999999999999 BTC left to buy. A piece already on its way may still fill.';
  const remove: Draft = { do: 'protect', market: BTC, stop: 'none', target: 'keep' };
  await tab.send(await said({ ...stop, target: 'keep' }));
  const held = [...x.orders.values()].find((one) => one.trigger?.role === 'stop_loss' && one.status === 'open')!;
  const own = { ...spread, stop: '48000', monitoredStopId: held.venueClientOrderId };
  local.set({ is: 'known', at: 1, value: [own] });
  const cancel: Draft = { do: 'cancel', market: BTC, orders: [held.venueClientOrderId!] };
  const move: Draft = { do: 'change order', orderId: held.venueClientOrderId!, price: '47000' };
  expect(await about(move)).toBe(left);
  expect(await about({ ...stop, stop: '47000' })).toBe(left);
  local.set({ is: 'known', at: 1, value: [{ ...own, monitoredStopId: 'replaced' }] });
  expect(await about(move)).not.toContain('also stops your spread');
  expect(await about(move)).toContain('can add to your long');
  local.set({ is: 'known', at: 1, value: [own] });
  for (const draft of [remove, cancel]) {
    expect(await about(draft)).toBe(left);
    for (const value of [
      { ...own, stop: undefined },
      { ...own, stop: '47000' },
      { ...own, monitoredStopId: 'different' },
      { ...own, monitoredStopId: null },
      { ...own, status: 'cancelled' },
      { ...own, status: 'completed' },
      { ...own, symbol: 'ETH-PERP' },
      { ...own, owner: 'another' },
    ]) {
      local.set({ is: 'known', at: 2, value: [value as Spread] });
      expect(await about(draft)).toBe('');
    }
    local.set({ is: 'known', at: 3, value: [{ ...own, status: 'cancelling' }] });
    expect(await about(draft)).toContain('spread is stopping with 0.317499999999999999 BTC unfilled');
    local.set({ is: 'old', at: 3, value: [own] });
    expect(await about(draft)).toContain('Spread orders are being checked');
    expect(await about(draft)).not.toContain('0.317499999999999999');
    local.set({ is: 'unknown', why: 'TEST' });
    expect(await about(draft)).toContain('Spread orders couldn’t be read');
    local.set({ is: 'known', at: 4, value: [own] });
  }
  expect(tab.preview(remove).problems).toContainEqual(expect.objectContaining({ weight: 'warns', words: left }));
  expect(await tab.send(await said(remove))).toMatchObject({ result: 'accepted' });
});

// Catches: one of several stops at the spread's price taken away, read as the sure end of it or as no change.
it('doesn’t claim to know which of several stops the spread hangs on', () => {
  const one = {
    symbol: BTC,
    side: 'sell',
    status: 'open',
    venueClientOrderId: 'first',
    reduceOnly: true,
    trigger: { role: 'stop_loss', price: '48000.0', state: 'waiting', source: 'mark', triggeredAt: null, failure: null },
  } as const;
  const next = { ...one, venueClientOrderId: 'second' };
  type Stop = Parameters<typeof withoutStops>[2]['gone'][number];
  const words = (gone: Stop[], stay: Stop[], monitoredStopId?: string) =>
    withoutStops({ rows: [inPieces({ ...spread, stop: '48000', monitoredStopId })], doubt: undefined }, BTC, { gone, stay }).map(
      (x) => x.words,
    );
  const possible = ['This can also stop your spread with 0.317499999999999999 BTC left to buy.'];
  expect(words([one], [next])).toEqual(possible);
  expect(words([one], [])).toEqual(possible);
  expect(words([one], [], 'first')[0]).toContain('This also stops your spread');
  expect(words([one], [next], 'first')).toEqual(words([one], [], 'first'));
  expect(words([one], [next], 'second')).toEqual([]);
  expect(words([one], [], 'second')).toEqual([]);
  expect(words([one, next], [], 'second')).toEqual(words([one], [], 'first'));
  expect(words([{ ...one, venueClientOrderId: null }], [], 'first')).toEqual(possible);
  for (const other of [
    { ...one, waitsForEntry: true },
    { ...one, reduceOnly: false },
    { ...one, status: 'canceled' },
    { ...one, status: 'cancelled' },
    { ...one, trigger: { ...one.trigger, state: 'triggered' } },
    { ...one, trigger: { ...one.trigger, role: 'take_profit' } },
    { ...one, side: 'buy' },
    { ...one, symbol: 'ETH-PERP' },
  ] as const)
    expect(words([other], [], 'first')).toEqual([]);
});
