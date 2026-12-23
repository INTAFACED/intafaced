import { describe, expect, it } from 'vitest';
import { dec } from '../../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { netAt, type FeeBasis } from './exit-figures';
import { onTheWay } from './pointed-path';

const partial = (order: Partial<VenueOrder>): VenueOrder => order as VenueOrder;
const waits = (side: 'buy' | 'sell', amount: string, price: string, more: Partial<VenueOrder> = {}) => {
  const rests = { symbol: 'SOL-PERP', side, type: 'limit', price, amount, remaining: amount, status: 'open' } as const;
  return partial({ ...rests, reduceOnly: false, trigger: null, venueClientOrderId: `${side}-${price}`, ...more });
};
const trigger = (role: 'take_profit' | 'stop_loss', price: string, state: 'waiting' | 'triggered' = 'waiting') =>
  ({ role, price, source: 'mark', state, triggeredAt: null, failure: null }) as const;
const exit = (role: 'take_profit' | 'stop_loss', side: 'buy' | 'sell', amount: string, price: string, more: Partial<VenueOrder> = {}) =>
  waits(side, amount, price, { type: 'market', reduceOnly: true, trigger: trigger(role, price), ...more });
const held = (side: 'long' | 'short', size: string, entryPrice: string, markPrice: string) =>
  ({ symbol: 'SOL-PERP', side, size, entryPrice, markPrice }) as VenuePosition;

const FREE: FeeBasis = { ok: true, openingFees: 0n, closeFeeBps: 0n, trade: null };
/** What the practice account paid: 4.5 bps to take, 1.5 bps to rest. */
const PAID: FeeBasis = { ok: true, openingFees: dec('0.0153830')!, closeFeeBps: dec('4.5')!, restingFeeBps: dec('1.5')!, trade: null };
const cents = (net: string | null) => (net === null ? null : Number(net).toFixed(2));
const long = held('long', '0.58', '58.939', '58.95');

describe('what a position makes by a price, with the orders that fill on the way there', () => {
  // Catches: a result shown at a price that leaves out an order filling before it; each figure is a valid one, and only the sum by hand differs.
  it('counts a sell above and a buy below the market, and names them', () => {
    const sell = waits('sell', '0.3', '59.15');
    const buy = waits('buy', '0.2', '58.6');
    const orders = [sell, buy];
    expect([cents(netAt(long, '59.35', PAID)), cents(netAt(long, '57.85', PAID))]).toEqual(['0.21', '-0.66']);
    const up = onTheWay({ position: long, mark: '58.95', to: '59.35', orders, basis: PAID, size: '0.58' });
    expect([cents(up.net), up.met, up.left]).toEqual(['0.15', [sell], null]);
    const down = onTheWay({ position: long, mark: '58.95', to: '57.85', orders, basis: PAID, size: '0.58' });
    expect([cents(down.net), down.met, down.left]).toEqual(['-0.82', [buy], { side: 'long', size: '0.2' }]);
  });

  // Catches: another figure than the desk's own at a price no order waits before.
  it('is the plain result when nothing fills on the way', () => {
    const orders = [waits('sell', '0.3', '59.15'), waits('buy', '0.2', '58.6'), waits('sell', '1', '59', { symbol: 'BTC-PERP' })];
    for (const [to, size] of [
      ['59.1', '0.58'],
      ['58.7', '0.58'],
      ['59.1', '0.29'],
    ] as const) {
      const now = onTheWay({ position: long, mark: '58.95', to, orders, basis: PAID, size });
      expect([now.net, now.met, now.left]).toEqual([netAt(long, to, PAID, { size, before: '0' }), [], null]);
    }
    expect(
      onTheWay({ position: long, mark: '58.95', to: '59.35', orders, basis: { ok: false, missing: 'fees' }, size: '0.58' }).net,
    ).toBeNull();
  });

  const short = held('short', '2', '100', '100');
  it.each([
    [
      'a sell larger than the long turns it, and that short is closed there too',
      held('long', '1', '100', '100'),
      '110',
      [waits('sell', '3', '104')],
      '1',
      '-8',
      '2 short',
    ],
    ['a buy under a short takes profit first', short, '90', [waits('buy', '0.5', '95')], '2', '17.5', null],
    [
      'a reduce-only sell never closes more than is held',
      held('long', '1', '100', '100'),
      '110',
      [waits('sell', '5', '104', { reduceOnly: true })],
      '1',
      '4',
      null,
    ],
    [
      'a nearer target counts with the rest that is taken here',
      held('long', '2', '100', '100'),
      '110',
      [exit('take_profit', 'sell', '1', '105')],
      '1',
      '15',
      null,
    ],
    [
      'a buy above the market that waits to break out adds first',
      held('long', '1', '100', '100'),
      '110',
      [exit('stop_loss', 'buy', '1', '105', { reduceOnly: false })],
      '1',
      '15',
      '1 long',
    ],
    [
      'a half closes at the average price the added part leaves',
      held('long', '1', '100', '100'),
      '90',
      [waits('buy', '1', '96')],
      '0.5',
      '-4',
      '1.5 long',
    ],
    [
      'a stop that has fired already waits for nothing',
      held('long', '1', '100', '100'),
      '90',
      [exit('stop_loss', 'sell', '1', '95', { trigger: trigger('stop_loss', '95', 'triggered') })],
      '1',
      '-10',
      null,
    ],
  ] as const)('%s', (_name, position, to, orders, size, net, left) => {
    const now = onTheWay({ position, mark: position.markPrice, to, orders, basis: FREE, size });
    expect([now.net, now.left && `${now.left.size} ${now.left.side}`]).toEqual([net, left]);
  });

  // Catches: a stop that shows the loss of an order it doesn't close, or leaves out one it does; a stop keeps the size it was placed with.
  it.each([
    ['as large as the position leaves the added part open', '1', [], '-10', 0, '1 long'],
    ['large enough for both closes both', '2', [], '-16', 1, null],
    ['that reaches into the added part counts only that part of it', '1.5', [], '-13', 1, '0.5 long'],
    ['on a part of the position shows the loss on that part', '0.5', [], '-5', 0, '1.5 long'],
    ['doesn’t count an order that brings its own stop', '1', ['93'], '-10', 0, null],
  ] as const)('a stop %s', (_name, rests, ownStops, net, met, left) => {
    const own = ownStops.map((price) => exit('stop_loss', 'sell', '1', price, { waitsForEntry: true, parentClientOrderId: 'buy-96' }));
    const size = rests === '0.5' ? '0.5' : '1';
    const position = held('long', '1', '100', '100');
    const now = onTheWay({ position, mark: '100', to: '90', orders: [waits('buy', '1', '96'), ...own], basis: FREE, size, rests });
    expect([now.net, now.met.length, now.left && `${now.left.size} ${now.left.side}`]).toEqual([net, met, left]);
  });

  // Catches: the stop of an order that waits counted before that order has filled, or never; it reads as open the whole time.
  it('an exit that waits for its entry counts once the entry filled, and is not guessed when its entry is unknown', () => {
    const entry = waits('buy', '1', '98');
    const child = exit('stop_loss', 'sell', '1', '95', { waitsForEntry: true, parentClientOrderId: 'buy-98' });
    const at = (orders: readonly VenueOrder[]) =>
      onTheWay({ position: held('long', '1', '100', '100'), mark: '100', to: '90', orders, basis: FREE, size: '1' });
    expect([at([child]).net, at([child]).met]).toEqual(['-10', []]);
    expect([at([child, entry]).net, at([child, entry]).met, at([child, entry]).left]).toEqual(['-13', [entry, child], null]);
    expect(at([{ ...child, parentClientOrderId: null }, entry]).net).toBeNull();
  });
});
