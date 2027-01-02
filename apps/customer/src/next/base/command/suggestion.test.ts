/** The question in the empty search: what fits the hour, and never before news about a trade. TEST figures. */
import { expect, it, vi } from 'vitest';
import type { Live, Plug, Trade } from '../../plug.ts';
import { still } from '../known.ts';
import { morningAsked } from './morning-said.ts';
import { lastOf } from './morning.ts';
import { veil } from '../veil.ts';
import { withSuggested } from './suggested.ts';
import { suggestionFor } from './suggestion.ts';

const live = <T>(value: T): Live<T> => still({ is: 'known', value, at: 0 });
const at = (day: number, hour: number): number => new Date(2026, 11, day, hour).getTime();
const closed = (...when: number[]): Live<readonly Trade[]> => live(when.map((closedAt) => ({ closedAt }) as Trade));
const plug = (more: object = {}, morning: object = {}): Plug =>
  ({
    mode: 'practice',
    lines: { on: true },
    who: live({ as: 'person' }),
    dangers: live([]),
    positions: live([]),
    orders: live([]),
    bills: live([]),
    reading: live([]),
    trades: closed(at(30, 15)),
    kept: () => live(morning),
    ...more,
  }) as object as Plug;
const MORNING = at(31, 8);

// Catches: a trader with nothing open who is asked "Am I safe?" every morning, and never meets the page that sets up the whole morning.
it('offers the morning before the first trade of the day, and the same one again once there was one', () => {
  expect(suggestionFor(plug(), true, MORNING)).toBe('Set up my morning');
  expect(suggestionFor(plug({}, { parts: ['risk 1%'], on: at(30, 8) }), true, MORNING)).toBe('Same morning as last time');
  // What it offers has to be a sentence the search knows.
  for (const one of ['Set up my morning', 'Same morning as last time']) expect(morningAsked(one)).not.toBe(null);
  // Set already, in the afternoon, for somebody who never traded, and while that isn't known.
  for (const no of [
    suggestionFor(plug({}, { parts: ['risk 1%'], on: at(31, 7) }), true, MORNING),
    suggestionFor(plug(), true, at(31, 14)),
    suggestionFor(plug({ trades: closed() }), true, MORNING),
    suggestionFor(plug({ trades: still({ is: 'loading' }) }), true, MORNING),
    suggestionFor(plug({ kept: () => still({ is: 'loading' }) }), true, MORNING),
  ])
    expect(no).toBe('Am I safe?');
});
it('asks how they trade after a trade of today, once there are enough of them', () => {
  const some = [at(31, 9), at(30, 9), at(30, 8), at(29, 9), at(29, 8)];
  expect(suggestionFor(plug({ trades: closed(...some) }), true, at(31, 10))).toBe('How am I trading?');
  // The desk's search has no answer to it.
  expect(suggestionFor(plug({ trades: closed(...some) }), false, at(31, 10))).toBe('Am I safe?');
  expect(suggestionFor(plug({ trades: closed(...some.slice(1)) }), true, at(30, 10))).toBe('Am I safe?');
});
// Catches: a question of the day in the place of the one about an open trade or a waiting order.
it('goes behind whatever is open, waits, or needs them', () => {
  expect(suggestionFor(plug({ dangers: live([{ market: 'ETH-PERP' }]) }), true, MORNING)).toBe('Which trade needs attention?');
  expect(suggestionFor(plug({ positions: live([{}]) }), true, MORNING)).toBe('Can I sleep?');
  expect(suggestionFor(plug({ orders: live([{}]) }), true, MORNING)).toBe('How many orders are waiting?');
});
// Catches: the field that says "Can I sleep?" while the list it opens has no such line, one that stands there twice, and one that tells of a hidden trade.
it('is the first line of the empty search, once', () => {
  const says = (p: Plug): string[] =>
      withSuggested(p, [
        ['How am I trading?', ''],
        ['can I walk away?', ''],
        ['nvidia', ''],
      ]).map(([say]) => say),
    open = plug({ positions: live([{}]) });
  expect(says(open)).toEqual(['Can I sleep?', 'How am I trading?', 'nvidia']);
  const now = Date.now(),
    traded = plug({ trades: closed(now, now, now, now, now) });
  expect(says(traded)).toEqual(['How am I trading?', 'can I walk away?', 'nvidia']);
  const hides = vi.spyOn(veil, 'on').mockReturnValue(true);
  expect(says(open)).toEqual(['How am I trading?', 'can I walk away?', 'nvidia']);
  hides.mockRestore();
});
// Catches: the page that writes its morning where the search doesn't look, so that it asks for a morning that is set until the page is loaded anew (seen on a walk).
it('stops asking for the morning the moment it is set', () => {
  // As the browser keeps it: every call makes a reader of its own, and one doesn't hear what another wrote.
  const kept = (): Live<unknown> & { set(next: unknown): void } => {
    let now: unknown = {};
    return { read: () => ({ is: 'known', value: now, at: 0 }), watch: () => () => {}, set: (next) => void (now = next) };
  };
  const p = plug({ kept });
  vi.useFakeTimers({ now: MORNING });
  expect(suggestionFor(p)).toBe('Set up my morning');
  lastOf({ plug: p }).keep({ parts: ['risk 1%'], struck: [] });
  expect(suggestionFor(p)).toBe('Am I safe?');
  vi.setSystemTime(MORNING + 86_400_000);
  expect(suggestionFor(p)).toBe('Same morning as last time');
  vi.useRealTimers();
});
