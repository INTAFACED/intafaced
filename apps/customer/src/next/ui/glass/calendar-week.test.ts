/** ⌘K and the page around it, asked together. Each is right by itself: only both show whose answer stands. */
import { expect, it } from 'vitest';
import { Command } from '../../base/command/index.ts';
import { cell } from '../../live/cell.ts';
import { answersFrom } from '../../live/rest/index.ts';
import type { ToldReads } from '../../live/rest/told.ts';
import type { Account, Change, Event, Known, Live, Market, Plug, Quote, Who } from '../../plug.ts';
import type { Money, Results } from '../../plug/money.ts';
import { asked, understood } from './asked.tsx';

const partial = <T>(one: Partial<T>): T => one as T;
// a Tuesday, by this machine's own clock
const NOW = new Date(2026, 11, 22, 15).getTime(),
  DAY = 86_400_000;
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: NOW });
const live = <T>(value: T): Live<T> => ({ read: () => known(value), watch: () => () => undefined });

// Catches: "You paid $7.25 in fees this week" among the findings, and −$107.25 for the very question it asks, because the last 7 days have the
// Thursday before in them (#18697).
it('answers "this week" from Monday, as the findings do, and leaves the last 7 days to the line that says so', () => {
  const [thursday, monday] = [NOW - 5 * DAY, NOW - DAY],
    who = cell<Who>(known({ as: 'person', name: null, blocked: null })),
    paid = (at: number, amount: string) => partial<Event>({ what: 'funding', at, amount }),
    rest = answersFrom(
      partial<ToldReads>({
        who,
        positions: cell(known([])),
        paid: cell(
          known([
            { at: monday, fee: '7.25' },
            { at: thursday, fee: '100' },
          ]),
        ),
        events: cell(known([paid(monday, '-1.5'), paid(thursday, '-20')])),
        reach: NOW - 7 * DAY,
        now: () => NOW,
      }),
    ),
    plug = partial<Plug>({
      mode: 'test',
      who,
      rest,
      markets: live([
        partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', name: 'Ethereum', kind: 'perp', group: 'crypto', open: true }),
      ]),
      positions: live([]),
      orders: live([]),
      dangers: live([]),
      holdings: live([]),
      watchlist: { ...live([]), set: () => undefined },
      quotes: live({}),
      account: live(partial<Account>({})),
      quote: () => live(partial<Quote>({})),
      book: () => live({ bids: [], asks: [] }),
      change: () => live(partial<Change>({ fees: '-107.25' })),
      money: partial<Money>({
        results: () => live(partial<Results>({ fees: '-107.25', funding: '-21.5' })),
        moves: live([]),
        mayLeave: live('0'),
        ways: live([]),
        statements: live([]),
        people: live([]),
      }),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    }),
    box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined }),
    both = (text: string) => {
      box.type(text);
      const { rows } = box.read();
      return [understood(rows), asked(plug, text, understood(rows))?.title, rows.find((r) => r.typed)?.title];
    };
  box.open();
  expect(both('what did i pay in fees this week')).toEqual([false, '−$7.25 in fees this week', undefined]);
  expect(both('what did i pay in funding this week')).toEqual([false, '−$1.50 in funding this week', undefined]);
  expect(both('fees 7d')).toEqual([true, undefined, '−107.25 USDC']);
});
