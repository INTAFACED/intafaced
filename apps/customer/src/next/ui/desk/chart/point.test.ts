import { describe, expect, it } from 'vitest';
import type { Draft, Order, Plug, Position, Preview } from '../../../plug.ts';
import { atPoint, endWords, growing, onTheWay } from './point.ts';

// What a touched price offers on an open trade, on the desk and on the phone. TEST figures.
const row = (more: Partial<Position> = {}) =>
  ({
    market: 'ETH-PERP',
    side: 'long',
    size: '1',
    entry: '3000',
    guards: [],
    guardsRead: 'known',
    stop: null,
    target: null,
    ...more,
  }) as Position;
const plug = (answer: (d: Draft) => Partial<Preview>, mode: Plug['mode'] = 'practice') =>
  ({ mode, preview: (d: Draft) => ({ problems: [], ...answer(d) }) as Preview }) as Plug;
const makes = (d: Draft): Partial<Preview> => (d.do === 'close' ? { effect: 'shrinks', fromEntry: '40' } : { fromEntry: '90' });

describe('a price that is touched on an open trade', () => {
  it('is its stop on the losing side and its target on the other, for a long and for a short', () => {
    const long = row(),
      short = row({ side: 'short' });
    expect(atPoint(plug(makes), long, '2900', '3000', [])?.all?.draft).toEqual({
      do: 'protect',
      market: 'ETH-PERP',
      stop: '2900',
      target: 'keep',
    });
    expect(atPoint(plug(makes), long, '3100', '3000', [])?.all?.draft).toEqual({
      do: 'protect',
      market: 'ETH-PERP',
      stop: 'keep',
      target: '3100',
    });
    expect(atPoint(plug(makes), short, '3100', '3000', [])?.all?.draft).toMatchObject({ stop: '3100', target: 'keep' });
    expect(atPoint(plug(makes), short, '2900', '3000', [])?.all?.draft).toMatchObject({ stop: 'keep', target: '2900' });
  });
  it('takes half only where it earns, at exactly that price, and never more than half', () => {
    expect(atPoint(plug(makes), row(), '3100', '3000', [])?.half?.draft).toEqual({
      do: 'close',
      market: 'ETH-PERP',
      kind: 'limit',
      price: '3100',
      share: '0.5',
    });
    expect(atPoint(plug(makes), row(), '2900', '3000', [])?.half).toBeNull();
  });
  // Catches: a stop offered over exits that were never read, which would take the place of one nobody knows of.
  it('offers nothing while the exits are not known, or where nothing may be sent', () => {
    for (const guardsRead of ['unknown', 'old'] as const) expect(atPoint(plug(makes), row({ guardsRead }), '2900', '3000', [])).toBeNull();
    expect(atPoint(plug(makes, 'watching'), row(), '2900', '3000', [])).toBeNull();
    expect(atPoint(plug(makes), row(), '3000', '3000', [])).toBeNull();
  });
  // Catches: a full stop that looks movable only because one price has an extra decimal zero, and a partial stop that cannot be extended at that price.
  it('treats equal prices alike and can still cover the rest of the trade', () => {
    const stopped = (covers: string) =>
      row({
        stop: { orderId: 's', trigger: '2900.0', covers, result: null, open: null },
        guards: [{ orderId: 's', kind: 'stop', trigger: '2900.0', covers, state: 'armed', rests: 'exchange' }],
      });
    for (const price of ['2900', '2900.0']) {
      expect(atPoint(plug(makes), stopped('1'), price, '3000', [])).toBeNull();
      expect(atPoint(plug(makes), stopped('0.25'), price, '3000', [])?.all?.draft).toEqual({
        do: 'protect',
        market: 'ETH-PERP',
        stop: price,
        target: 'keep',
      });
    }
  });
  it('offers nothing the engine refuses', () => {
    const refuses = plug(() => ({ effect: 'shrinks', fromEntry: '1', problems: [{ field: 'stop', words: 'TEST', weight: 'stops' }] }));
    for (const price of ['2900', '3100']) expect(atPoint(refuses, row(), price, '3000', []), price).toBeNull();
  });
  it('calls an exit that loses no profit', () => {
    const loses = atPoint(
      plug(() => ({ fromEntry: '-5' })),
      row(),
      '3001',
      '3000',
      [],
    )!;
    expect(endWords(loses)).toBe('Close here');
    expect(endWords(atPoint(plug(makes), row(), '3100', '3000', [])!)).toBe('Take profit');
    expect(endWords(atPoint(plug(makes), row(), '2900', '3000', [])!)).toBe('Stop here');
  });
});

it('counts only the orders a price meets on its way, and apart those that make the trade larger', () => {
  const order = (id: string, side: 'buy' | 'sell', price: string, more: Partial<Order> = {}) =>
    ({ id, market: 'ETH-PERP', kind: 'limit', side, price, ...more }) as Order;
  const all = [
    order('buy', 'buy', '2950'),
    order('sell', 'sell', '2940'),
    order('beyond', 'buy', '2800'),
    order('above', 'sell', '3100'),
    order('closes', 'sell', '2960', { closesOnly: true }),
    order('elsewhere', 'buy', '2950', { market: 'BTC-PERP' }),
  ];
  const met = onTheWay(all, 'ETH-PERP', '3000', '2900');
  expect(met.map((o) => o.id)).toEqual(['buy', 'sell']);
  expect(growing(met, row()).map((o) => o.id)).toEqual(['buy']);
  expect(growing(met, row({ side: 'short' })).map((o) => o.id)).toEqual(['sell']);
});
