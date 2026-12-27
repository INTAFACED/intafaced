/** ⌘K and the page around it, asked together. Each is right by itself: only both show whose answer stands. */
import { expect, it, vi } from 'vitest';
import { Command } from '../../base/command/index.ts';
import { cell } from '../../live/cell.ts';
import { answersFrom, comingAnswers } from '../../live/rest/index.ts';
import * as answers from '../../live/rest/told.ts';
import type { ToldReads } from '../../live/rest/told.ts';
import type { Account, Change, Event, Known, Live, Market, Plug, Quote, Who } from '../../plug.ts';
import type { Money, Results } from '../../plug/money.ts';
import { asked, understood } from './asked.tsx';

// `answersFrom` answers from what it is handed. The app's own readers beside it bring the exchange, the wallet and the services along, and nothing here asks
// them: they stay out, and one that is asked after all has no such export and fails the test.
vi.mock('../../live/account.ts', () => ({ whose: {} }));
vi.mock('../../live/market.ts', () => ({}));
vi.mock('../../live/money/index.ts', () => ({}));
vi.mock('../../live/money/lists.ts', () => ({}));
vi.mock('../../live/money/rooms.ts', () => ({}));
vi.mock('../../live/money/then.ts', () => ({}));
vi.mock('../../live/trades.ts', () => ({}));

const partial = <T>(one: Partial<T>): T => one as T;
// a Tuesday, by this machine's own clock
const NOW = new Date(2026, 11, 22, 15).getTime(),
  DAY = 86_400_000;
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: NOW });
const live = <T>(value: T): Live<T> => ({ read: () => known(value), watch: () => () => undefined });

// Catches: "You paid $7.25 in fees this week" among the findings, and −$107.25 for the very question it asks, because the last 7 days have the
// Thursday before in them (#18697).
it('gives a question about the last days one answer, the same as the findings, and leaves the row to what is no question', () => {
  // `before`: within 168 hours, and on the day before the seven that the account counts
  const [thursday, monday, before] = [NOW - 5 * DAY, NOW - DAY, NOW - 7 * DAY + 3_600_000],
    who = cell<Who>(known({ as: 'person', name: null, blocked: null })),
    paid = (at: number, amount: string) => partial<Event>({ what: 'funding', at, amount }),
    rest = answersFrom(
      partial<ToldReads>({
        who,
        positions: cell(known([])),
        paid: cell(
          known([
            { at: monday, for: 'trading', fee: '7.25', why: null },
            { at: thursday, for: 'trading', fee: '100', why: null },
            { at: before, for: 'trading', fee: '9', why: null },
          ]),
        ),
        events: cell(known([paid(monday, '-1.5'), paid(thursday, '-20'), paid(before, '-3')])),
        reach: NOW - 7 * DAY,
        now: () => NOW,
      }),
      { ...comingAnswers(async () => answers), now: () => answers },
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
      change: () => live(partial<Change>({ fees: '-116.25' })),
      money: partial<Money>({
        results: () => live(partial<Results>({ fees: '-116.25', funding: '-24.5' })),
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
  // Catches: two sums for one question, −$107.25 on a card and −116.25 in the row under it, for a fee paid in the part of a day in which they differ.
  for (const text of ['what did I pay in fees in the last 7 days?', 'how much did I pay in fees over the past 7 days'])
    expect(both(text), text).toEqual([false, '−$107.25 in fees in the last 7 days', undefined]);
  expect(both('what did I pay in funding in the last 7 days?')).toEqual([false, '−$21.50 in funding in the last 7 days', undefined]);
  // no question, or one further back than the account's own answer reaches: the row alone answers
  for (const text of ['fees 7d', 'fees last 7 days', 'fees last 7 days?', 'what did I pay in fees this month?'])
    expect(both(text), text).toEqual([true, undefined, '−116.25 USDC']);
});
