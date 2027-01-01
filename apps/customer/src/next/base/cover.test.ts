/** Catches: "Your ANT short has a stop" over a trade of which 94% has none, so that somebody leaves it alone. */
import { expect, it } from 'vitest';
import type { Exit, Guard, Position } from '../plug.ts';
import { coverAll, coverOf, coversRest, isPart, shareCovered } from './cover.ts';
import { isWithout } from './fired.ts';
import { aged, exitChange, heldIn, type Held } from './held.ts';

const exit = (more: Partial<Exit> = {}): Exit => ({ orderId: '1', trigger: '158.8', result: null, open: null, ...more });
const short = (more: Partial<Position> = {}): Position =>
  ({ market: 'ANT-PERP', side: 'short', size: '130.34', stop: null, target: null, guards: [], guardsRead: 'known', ...more }) as Position;
const guard = (trigger: string, covers: string): Guard =>
  ({ orderId: trigger, kind: 'stop', trigger, covers, state: 'armed', rests: 'exchange' }) as Guard;
const part = short({ stop: exit({ covers: '0.060994322541046493', bare: '122.39' }), guards: [guard('158.8', '7.95')] });

// Catches: the stop editor offers to cover the rest at an old price when the position's coverage has gone stale.
it('offers the same price for the rest only while the partial stop is confirmed', () => {
  const edit = (p: Position) => exitChange(heldIn(part.market, { positions: [p], owned: null }), 'stop', '158.80');
  expect(edit(part)).toMatchObject({ now: '158.8', part: { bare: '122.39' }, changed: true, action: 'Review' });
  for (const p of [aged(part), { ...part, guardsRead: 'unknown' as const }]) {
    expect(coverOf(p).is).toBe('part');
    expect(coverAll(p)).toBeNull();
    expect(coversRest(p, coverAll(part)!)).toBe(false);
    expect(edit(p)).toEqual({ now: undefined, part: null, changed: false, action: 'Stop loss not checked' });
  }
  expect(edit(short({ stop: exit() }))).toMatchObject({ changed: false, action: 'Your stop loss stands here' });
});
// Catches: "Your target stands here" from what was read last. A coin's target is one of its orders, and those are read apart from its stop.
it('says that a target stands only while it is read', () => {
  const edit = (h: Held) => exitChange(h, 'target', '140').action;
  const trade = (p: Position) => heldIn(part.market, { positions: [p], owned: null })!;
  const aims = short({ target: exit({ trigger: '140' }) });
  expect(edit(trade(aims))).toBe('Your target stands here');
  expect(edit(trade(aged(aims)))).toBe('Take profit not checked');
  expect(edit({ ...trade(aims), coin: true, read: 'unknown' })).toBe('Your target stands here');
});

it('tells a part as a part, to the last digit', () => {
  const cover = coverOf(part);
  expect(cover).toEqual({ is: 'part', at: '158.8', covered: '7.95', bare: '122.39', one: true });
  expect(cover.is === 'part' && shareCovered(cover, part.size)).toBe('6%');
  // An answer without the exact rest: from the share, which was rounded down.
  expect(coverOf({ ...part, stop: exit({ covers: '0.060994322541046493' }) })).toMatchObject({ covered: '7.95', bare: '122.39' });
  expect(isPart(short({ stop: exit() }))).toBe(false);
  const hair = coverOf(short({ stop: exit({ covers: '0.004', bare: '129.81864' }) }));
  expect(hair.is === 'part' && shareCovered(hair, '130.34')).toBe('under 1%');
});

it('covers the rest with one press at the price it has, and never guesses one', () => {
  const all = { do: 'protect', market: 'ANT-PERP', stop: '158.8', target: 'keep' } as const;
  expect(coverAll(part)).toEqual(all);
  expect(coversRest(part, { ...all, market: 'BTC-PERP' })).toBe(false);
  expect(coversRest(part, { ...all, target: 'none' })).toBe(false);
  expect([coversRest(part, { ...all, stop: '158.80' }), coversRest(part, { ...all, stop: '160' }), coversRest(undefined, all)]).toEqual([
    true,
    false,
    false,
  ]);
  const two = short({ stop: exit({ covers: '0.1', bare: '117.306' }), guards: [guard('158.8', '7.95'), guard('170', '5.084')] });
  expect([coverOf(two).is, coverAll(two)]).toEqual(['part', null]);
  // Nothing is missing, it comes after the liquidation, there is none, or nobody could read it: no such press.
  const late = short({ stop: exit({ covers: '0', bare: '130.34' }) });
  expect([short({ stop: exit() }), late, short(), short({ guardsRead: 'unknown' })].map((p) => [coverOf(p).is, coverAll(p)])).toEqual([
    ['whole', null],
    ['late', null],
    ['none', null],
    ['unread', null],
  ]);
});

// Catches: "no stop" claimed when guards are stale ('old'), unread ('unknown'), runtime-missing, or when a stop already fired and is still filling; types alone cannot guard stale ('old') or fired states, and a runtime caller could still omit guardsRead.
it('fails closed on stale, unread, missing or fired stops and honestly classifies partial and late stops', () => {
  const fired = { trigger: '158.8', done: '30', left: '100.34' };
  const missing = (p: Position): Position => {
    const copy: Partial<Position> = { ...p };
    delete copy.guardsRead;
    return copy as Position;
  };
  expect(isWithout(short())).toBe(true);
  expect(coverOf(short())).toEqual({ is: 'none' });
  for (const blind of [short({ guardsRead: 'unknown' }), short({ guardsRead: 'old' }), missing(short())]) {
    expect(isWithout(blind)).toBe(false);
    expect(coverOf(blind)).toEqual({ is: 'unread' });
  }
  for (const guardsRead of ['known', 'old', 'unknown'] as const) {
    const filling = short({ fired, guardsRead });
    expect(isWithout(filling)).toBe(false);
    expect(coverOf(filling)).toEqual({ is: 'fired' });
  }
  expect(coverOf(short({ stop: exit(), guardsRead: 'old' }))).toEqual({ is: 'whole', at: '158.8' });
  expect(isWithout(short({ stop: exit(), guardsRead: 'old' }))).toBe(false);
  const partialStop = short({ size: '100', stop: exit({ covers: '0.4' }), guards: [guard('158.8', '40')] });
  expect(coverOf(partialStop)).toEqual({ is: 'part', at: '158.8', covered: '40', bare: '60', one: true });
  expect(isWithout(partialStop)).toBe(false);
  // Catches: "Every open trade has a stop for the full size" over a stop that a fast move can jump over, or that may come after the liquidation.
  for (const unsure of ['limit', 'end'] as const) {
    expect(coverOf(short({ stop: exit({ unsure }) }))).toEqual({ is: 'unsure', at: '158.8', why: unsure });
    expect(coverAll(short({ stop: exit({ unsure }) }))).toBeNull();
  }
  expect(coverOf(short({ stop: exit(), guardsRead: 'unknown' }))).toEqual({ is: 'unread' });
  const lateStop = short({ size: '100', stop: exit({ covers: '0' }) });
  expect(coverOf(lateStop)).toEqual({ is: 'late', at: '158.8' });
  expect(isWithout(lateStop)).toBe(false);
});
