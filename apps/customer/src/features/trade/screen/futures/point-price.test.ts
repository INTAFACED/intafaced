import { describe, expect, it } from 'vitest';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { pointedExit, sideAt, targetSize } from './point-price';

const partial = (order: Partial<VenueOrder>): VenueOrder => order as VenueOrder;
const held = (side: 'long' | 'short', size: string) => ({ symbol: 'BTC-PERP', side, size }) as VenuePosition;
const exit = (role: 'take_profit' | 'stop_loss', price: string, remaining: string, side: 'buy' | 'sell' = 'sell') =>
  partial({
    symbol: 'BTC-PERP',
    side,
    reduceOnly: true,
    remaining,
    venueClientOrderId: `${role}-${price}`,
    trigger: { role, price, source: 'mark', state: 'waiting', triggeredAt: null, failure: null },
  });
const at = (price: string) => ({ price, lot: '0.001' });

describe('what a press on a chart price asks for', () => {
  // Catches: a short read as a long, so its stop is offered as a target and fires at once; the side is a plain string to the types.
  it('puts profit above the market for a long and below it for a short, and offers nothing at the market or without one', () => {
    expect([sideAt(held('long', '1'), '101', '100'), sideAt(held('long', '1'), '99', '100')]).toEqual(['target', 'stop']);
    expect([sideAt(held('short', '1'), '101', '100'), sideAt(held('short', '1'), '99', '100')]).toEqual(['stop', 'target']);
    expect([sideAt(held('long', '1'), '100.0', '100'), sideAt(held('long', '1'), '99', null)]).toEqual([null, null]);
  });

  // Catches: targets that together sell more than is held, or a half rounded up past the market's step; every size is a valid string to the types.
  it.each([
    ['nothing set: all of it, or half rounded down to the step', '0.025', [], '110', '0.025', '0.012'],
    ['half set nearer: the rest once, not a half beside it', '0.02', [exit('take_profit', '105', '0.01')], '110', '0.01', null],
    ['a third set nearer: the rest, or a half that still fits', '0.03', [exit('take_profit', '105', '0.01')], '110', '0.02', '0.015'],
    ['all of it set further away: only a half on the way there', '0.02', [exit('take_profit', '120', '0.02')], '110', null, '0.01'],
    ['all of it set nearer: nothing is left by then', '0.02', [exit('take_profit', '105', '0.02')], '110', null, null],
    ['two halves set: no third one', '0.02', [exit('take_profit', '120', '0.01'), exit('take_profit', '130', '0.01')], '110', null, null],
    ['a target left over from a larger position: nothing more', '0.01', [exit('take_profit', '120', '0.05')], '130', null, null],
    ['one step held: no half of it', '0.001', [], '110', '0.001', null],
  ] as const)('%s', (_name, size, targets, price, rest, half) => {
    const position = held('long', size);
    expect(targetSize(position, targets, { ...at(price), share: 'rest' })).toBe(rest);
    expect(targetSize(position, targets, { ...at(price), share: 'half' })).toBe(half);
  });

  // Catches: a second stop placed beside the first, or one of several moved by guess; both leave the position closed for a size nobody chose.
  it('moves the one stop that rests, sets one when there is none, and leaves several alone', () => {
    const short = held('short', '2');
    const stop = (price: string) => exit('stop_loss', price, '2', 'buy');
    expect(pointedExit(short, [], 'stop', at('110'))).toEqual({ does: 'place', size: '2' });
    expect(pointedExit(short, [stop('120')], 'stop', at('110'))).toMatchObject({ does: 'move', order: { trigger: { price: '120' } } });
    expect(pointedExit(short, [stop('120'), stop('130')], 'stop', at('110'))).toEqual({ does: 'nothing', set: 2 });
  });
});
