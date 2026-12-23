import { describe, expect, it } from 'vitest';
import { coverage, firesAtOnce, whereItRests } from './venue-protect-logic';

describe('whereItRests', () => {
  const both = ['mark', 'last'] as const;
  it('rests on the venue when the venue judges triggers on the source, for every kind but a trailing stop', () => {
    for (const kind of ['take_profit', 'stop_loss', 'stop_market', 'stop_limit'] as const) {
      expect(whereItRests(kind, 'mark', both)).toBe('venue');
      expect(whereItRests(kind, 'last', both)).toBe('venue');
    }
  });
  it('runs on our engine for a trailing stop, or a stop market on the index or a mark the venue does not judge', () => {
    expect(whereItRests('trailing_stop', 'mark', both)).toBe('engine');
    expect(whereItRests('trailing_stop', 'index', both)).toBe('engine');
    expect(whereItRests('stop_market', 'index', both)).toBe('engine');
    expect(whereItRests('stop_market', 'mark', [])).toBe('engine');
  });
  it('is offered nowhere when neither the venue nor the engine judges it', () => {
    expect(whereItRests('trailing_stop', 'last', both)).toBe('none');
    expect(whereItRests('take_profit', 'index', both)).toBe('none');
    expect(whereItRests('stop_limit', 'index', both)).toBe('none');
    expect(whereItRests('take_profit', 'mark', undefined)).toBe('none');
  });
});

describe('coverage', () => {
  it('names the part a size covers and the rest it leaves, exactly', () => {
    expect(coverage('0.4', '1')).toEqual({ whole: false, covers: '0.4', of: '1', rest: '0.6' });
    expect(coverage('1', '1.5')).toEqual({ whole: false, covers: '1', of: '1.5', rest: '0.5' });
  });
  it('covers the whole position at or above its size', () => {
    expect(coverage('1', '1.0')).toEqual({ whole: true });
    expect(coverage('2', '1')).toEqual({ whole: true });
  });
  it('is unreadable for a blank, zero or malformed size', () => {
    expect(coverage('', '1')).toBeNull();
    expect(coverage('0', '1')).toBeNull();
    expect(coverage('abc', '1')).toBeNull();
    expect(coverage('1', '0')).toBeNull();
  });
});

// Catches: a stop on the far side of the price offered as protection: it is a well-formed order that the venue would fire the moment it rests.
describe('firesAtOnce says where an exit has to sit once the price has passed it', () => {
  const at = (kind: Parameters<typeof firesAtOnce>[0]['kind'], side: 'buy' | 'sell', triggerPrice: string, mark: string | null = '3000') =>
    firesAtOnce({ kind, side, triggerSource: 'mark', triggerPrice }, mark);
  it('for each side of a position, a stop and a target, the mark itself included', () => {
    expect([at('stop_loss', 'sell', '2999.9'), at('stop_loss', 'sell', '3000'), at('stop_limit', 'sell', '3100')]).toEqual([
      null,
      'below',
      'below',
    ]);
    expect([at('stop_market', 'buy', '3000.1'), at('stop_market', 'buy', '3000')]).toEqual([null, 'above']);
    expect([at('take_profit', 'sell', '3001'), at('take_profit', 'sell', '2999')]).toEqual([null, 'above']);
    expect([at('take_profit_limit', 'buy', '2999'), at('take_profit_limit', 'buy', '3001')]).toEqual([null, 'below']);
  });
  // Catches: a stop refused as already passed when no price was read or the mark does not fire it; a missing price is a valid type.
  it('judges nothing it cannot: a trailing stop, a price not read, or an exit the mark does not fire', () => {
    expect(at('trailing_stop', 'sell', '3100')).toBeNull();
    expect(at('stop_loss', 'sell', '3100', null)).toBeNull();
    expect(firesAtOnce({ kind: 'stop_loss', side: 'sell', triggerSource: 'last', triggerPrice: '3100' }, '3000')).toBeNull();
  });
});
