/** Catches: "Your ANT short has a stop" over a trade of which 94% has none, so that somebody leaves it alone. */
import { expect, it } from 'vitest';
import type { Exit, Guard, Position } from '../plug.ts';
import { coverAll, coverOf, coversRest, isPart, shareCovered } from './cover.ts';

const exit = (more: Partial<Exit> = {}): Exit => ({ orderId: '1', trigger: '158.8', result: null, open: null, ...more });
const short = (more: Partial<Position> = {}): Position =>
  ({ market: 'ANT-PERP', side: 'short', size: '130.34', stop: null, target: null, guards: [], guardsRead: 'known', ...more }) as Position;
const guard = (trigger: string, covers: string): Guard =>
  ({ orderId: trigger, kind: 'stop', trigger, covers, state: 'armed', rests: 'exchange' }) as Guard;
const part = short({ stop: exit({ covers: '0.060994322541046493', bare: '122.39' }), guards: [guard('158.8', '7.95')] });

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
