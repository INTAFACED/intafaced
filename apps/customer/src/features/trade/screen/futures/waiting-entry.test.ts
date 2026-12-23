import { describe, expect, it } from 'vitest';
import { firesNow, kindThatWaits, triggerOf } from '../../venue/waiting-entry';

describe('an entry that waits for its price', () => {
  // Catches: a breakout signed as a touch, or the side read the wrong way round, so it fires at once; both roles and both sides are
  // valid orders, and only this table says which one waits.
  it.each([
    ['buy', '46000', 'breakout', 'stop_loss'],
    ['buy', '44000', 'touch', 'take_profit'],
    ['sell', '44000', 'breakout', 'stop_loss'],
    ['sell', '46000', 'touch', 'take_profit'],
  ] as const)('%s at %s with the mark at 45,000 waits as a %s', (side, price, kind, role) => {
    const other = kind === 'breakout' ? 'touch' : 'breakout';
    expect(kindThatWaits(side, price, '45000')).toBe(kind);
    expect([firesNow(side, { kind, price }, '45000'), firesNow(side, { kind: other, price }, '45000')]).toEqual([false, true]);
    expect(firesNow(side, { kind, price }, price)).toBe(true);
    expect(triggerOf({ kind, price })).toEqual({ price, source: 'mark', role });
  });

  // Catches: a trader told a stop guards them when it is an entry that would open more, in the orders list or on the chart; the two
  // share a role and a trigger, and only reduce-only and who placed it tell them apart.

  // Catches: a deploy that empties the half-typed ticket of everyone on the page, or opens it as an entry; the kept text is JSON an
  // older build wrote, so no type sees the missing fields.
});
