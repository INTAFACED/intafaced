/** One account, one verdict: "Can I walk away?" says the same in every place that answers it. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { behindEach } from './base/aside';
import { lookedWalk } from './base/bare-trades';
import { Command } from './base/command';
import { ownOf, symbolOf } from './live/risk/own.testkit';
import { judge } from './night/judge';
import { Exchange, random, type Held, type Stop } from './night/storm.testkit';
import type { Account, Exit, Live, Plug, Position } from './plug';
import type { WorstDayMove } from './plug/lines';
import type { Leaving, Walk } from './plug/waits';
import { aloneBut, aloneTitle, staysWords } from './ui/columns/alone';
import { Engine, Shell } from './ui/desk/core';
import { LeavingLine } from './ui/desk/waits/cards';
import { asked } from './ui/glass/asked';

vi.stubGlobal('window', globalThis.window ?? new EventTarget());
const { walkOf } = await import('./live/risk/walk');

const partial = <T,>(one: Partial<T>): T => one as T;
const live = <T,>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });

/** The account as the app shows it. A stop counts where it closes all of the trade at the market. */
function positionsOf(x: Exchange): Position[] {
  return x.held.map((one) => {
    const stop = x.stops.find(({ id }) => id === one.id);
    const [size, mark] = [Math.abs(one.size), one.mark];
    return partial<Position>({
      market: symbolOf(one.id),
      side: one.size > 0 ? 'long' : 'short',
      size: String(size),
      mark: String(mark),
      entry: String(one.entry),
      value: String(size * mark),
      profit: String(one.size * (mark - one.entry)),
      margin: String((size * mark) / one.leverage),
      leverage: String(one.leverage),
      marginMode: 'cross',
      liquidation: null,
      stop: stop ? partial<Exit>({ orderId: 's', trigger: String(stop.at), result: null, open: null }) : null,
      target: null,
      guardsRead: 'known',
    });
  });
}

type Days = Readonly<Record<string, WorstDayMove>>;
interface Said {
  readonly yes: boolean;
  readonly words: string;
}
/** What each place says about this account. `own`: signed in. `looked`: the same account, pasted or borrowed. */
function everywhere(
  x: Exchange,
  worstDay: Days,
  is: 'known' | 'old' = 'known',
): { own: Record<string, Said>; looked: Record<string, Said> } {
  const positions = positionsOf(x);
  const read = <T,>(value: T): Live<T> => ({ ...live(value), read: () => ({ is, value, at: 0 }) });
  const equity = String(x.equity(''));
  const leaving = { words: '', stays: { stops: 0, targets: 0, orders: 0 }, ends: 0, bare: [], fix: null };
  const plugOf = (mode: Plug['mode'], walk: Walk): Plug =>
    partial<Plug>({
      mode,
      markets: live([]),
      positions: read(positions),
      holdings: live([]),
      orders: read([]),
      dangers: read([]),
      holds: live([]),
      watchlist: { ...live([]), set: () => undefined },
      quotes: read({}),
      account: live(partial<Account>({ equity })),
      who: live({ as: mode === 'watching' ? 'visitor' : 'person', name: null, blocked: null }),
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null), worstDay: live(worstDay) }),
      walkAway: read<Leaving>({ ...leaving, walk }),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    });
  const line = (plug: Plug): Said => {
    const box = new Command(plug, { here: () => 'BTC-PERP', open: () => undefined, prepareStop: vi.fn() });
    box.open('can i walk away');
    const words = box.read().rows[0]!.title;
    box.close();
    return { yes: !/^(?:No|This account: no)\b|can’t (?:tell|be checked|be confirmed)|^Reading/.test(words), words };
  };
  const window = (plug: Plug): Said => {
    const html = renderToStaticMarkup(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ review: () => undefined } as never}>
          <LeavingLine />
        </Shell.Provider>
      </Engine.Provider>,
    );
    const words = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    return { yes: words.includes('You can go'), words };
  };
  const phone = (plug: Plug): Said => {
    const said = asked(plug, 'can i walk away', false);
    const words = [said?.title, ...(said?.topic?.text ?? [])].join('. ');
    return { yes: words.startsWith('You can go'), words };
  };
  const night = judge(x.facts(), { worstDay }).answer;
  const mine = walkOf(ownOf(x), worstDay);
  const theirs = lookedWalk(positions, { backingEquity: behindEach(partial<Account>({ equity }), positions), worstDay }, false)!;
  return {
    own: {
      'the public page': { yes: night.is === 'go', words: `${night.words} ${night.line}` },
      'the command line': line(plugOf('test', mine)),
      'the window': window(plugOf('test', mine)),
      Home: { yes: aloneTitle(true, mine) === 'You can leave it alone', words: aloneTitle(true, mine) + aloneBut(mine) },
      'the phone': phone(plugOf('test', mine)),
    },
    looked: { 'its command line': line(plugOf('watching', theirs)), 'its window': window(plugOf('watching', theirs)) },
  };
}

const held = (id: string, size: number, mark: number, more: Partial<Held> = {}): Held => ({
  id,
  size,
  mark,
  entry: mark,
  leverage: 5,
  shared: true,
  own: 0,
  funding: 0,
  book: [[mark, 1e12]],
  ...more,
});
const stop = (id: string, at: number): Stop => ({
  id,
  at,
  size: 0,
  whole: true,
  worst: at * 0.9,
  type: 'market',
  time: at,
  target: null,
});
const account = (all: Held[], stops: Stop[] = [], cash = 10_000): Exchange => {
  const x = new Exchange('person');
  x.hours = 24;
  x.cash = { '': cash };
  x.held = all;
  x.stops = stops;
  return x;
};
const [btc, eth] = [held('BTC', 0.06, 50_000), held('ETH', 13, 60)];
const DAYS: Days = { 'BTC-PERP': { down: '0.2', up: '0.1' }, 'ETH-PERP': { down: '0.3', up: '0.25' } };

describe('can I walk away', () => {
  // Catches: "No. Your BTC trade has no auto-sell" in the command line and "You can go" in the window, about one account in one minute.
  it.each<[string, Exchange, RegExp]>([
    [
      'a long that no price can close by force',
      account([btc]),
      /BTC (?:trade )?has no auto-sell; this year’s worst drop would cost \$600\b/,
    ],
    [
      'the same beside a trade with its stop',
      account([btc, eth], [stop('ETH', 57)]),
      /BTC (?:trade )?has no auto-sell; this year’s worst drop would cost \$600\b/,
    ],
    ['two of them', account([btc, eth]), /BTC and ETH have no auto-sell; each one’s worst day this year would cost \$834 together/],
    [
      'a long and a short',
      account([btc, held('ETH', -13, 60)]),
      /BTC and ETH have no auto-sell or auto-close; each one’s worst day this year would cost \$795 together/,
    ],
    ['one that a fall does close', account([btc], [], 700), /BTC (?:trade )?has no auto-sell; this year’s worst drop would cost \$600\b/],
  ])('says no everywhere, names the trades and says what a bad day costs: %s', (_, x, says) => {
    const { own, looked } = everywhere(x, DAYS);
    for (const [place, { yes, words }] of Object.entries({ ...own, ...looked })) {
      expect(yes, `${place}: ${words}`).toBe(false);
      expect(words, place).toMatch(says);
    }
  });

  // Catches: one trade told twice in a row, "BTC has no auto-sell you can count on. Your BTC trade has no auto-sell; …" (seen on a walk).
  it('leaves a trade that the verdict names out of what stays at the exchange, and keeps one that it doesn’t name', () => {
    const words =
      '1 auto-sell stays at the exchange. BTC and ETH have no auto-sell or auto-close you can count on. The auto-sell on SOL covers only 1 of 2.';
    const leaving = (bare: string[]): Leaving => ({ words, stays: { stops: 1, targets: 0, orders: 0 }, ends: 0, bare, fix: null });
    const walk: Walk = { is: 'not yet', words: 'Not yet', line: 'TEST', fix: null, bare: ['BTC-PERP', 'ETH-PERP'] };
    expect(staysWords(leaving(['BTC-PERP', 'ETH-PERP']), walk)).toBe(
      '1 auto-sell stays at the exchange. The auto-sell on SOL covers only 1 of 2.',
    );
    expect(staysWords(leaving(['BTC-PERP', 'ETH-PERP', 'SOL-PERP']), walk)).toBe(words);
    expect(staysWords(leaving(['BTC-PERP']), null)).toBe(words);
  });

  it('says that the cost isn’t known where no past is read, and still no', () => {
    const x = account([btc, eth]);
    const { own, looked } = everywhere(x, { 'BTC-PERP': { down: null, up: null }, 'ETH-PERP': { down: null, up: null } });
    for (const [place, { yes, words }] of Object.entries({ ...own, ...looked })) {
      expect(yes, place).toBe(false);
      expect(words, place).toMatch(/BTC and ETH have no auto-sell; a 10% move against each would cost \$378 together/);
    }
  });

  it('says yes everywhere once every trade has its stop, and never for an account that is only looked at', () => {
    const { own, looked } = everywhere(account([btc, eth], [stop('BTC', 47_500), stop('ETH', 57)]), DAYS);
    for (const [place, { yes, words }] of Object.entries(own)) expect(yes, `${place}: ${words}`).toBe(true);
    for (const [place, { yes, words }] of Object.entries(looked)) {
      expect(yes, `${place}: ${words}`).toBe(false);
      expect(words, place).toMatch(/every trade has an auto-sell for all of it\. More can’t be checked from here/i);
    }
  });

  // Catches: "You can go", or a loss of before, still standing in one of them after the connection was gone.
  it('says neither yes nor what it costs in any place while the account is of before', () => {
    for (const stops of [[stop('BTC', 47_500), stop('ETH', 57)], []]) {
      const { own, looked } = everywhere(account([btc, eth], stops), DAYS, 'old');
      const places = { ...own, ...looked };
      for (const place of ['the command line', 'the window', 'the phone', 'its command line', 'its window'] as const) {
        const { yes, words } = places[place]!;
        expect(yes, `${place}: ${words}`).toBe(false);
        expect(words, place).toMatch(/risk can’t be confirmed|Reading your account/);
        expect(words, place).not.toMatch(/\$|every trade has|has no|You can go/);
      }
    }
  });

  it('never says yes in one place and no in another, for any account, nor yes while a trade has no stop', () => {
    const seen = { yes: 0, no: 0 };
    for (let i = 0; i < 150; i += 1) {
      const x = random('person');
      x.hours = 24;
      // The plain picture of a stop that `positionsOf` draws is wrong for the odd kinds, and money of its own is for other tests.
      x.stops = x.stops.map((one) => ({ ...one, whole: true, type: 'market', target: null }));
      if (x.held.length === 0 || x.held.some(({ shared, id }) => !shared || id.includes(':'))) continue;
      const { own, looked } = everywhere(x, Object.fromEntries(x.held.map(({ id }) => [symbolOf(id), DAYS['BTC-PERP']!])));
      const answers = new Set(Object.values(own).map(({ yes }) => yes));
      expect([...answers], JSON.stringify(own)).toHaveLength(1);
      const bare = x.held.some(({ id }) => !x.stops.some((one) => one.id === id));
      if (bare) expect(answers.has(true), JSON.stringify(own)).toBe(false);
      expect(Object.values(looked).some(({ yes }) => yes)).toBe(false);
      seen[answers.has(true) ? 'yes' : 'no'] += 1;
    }
    expect(Math.min(seen.yes, seen.no), JSON.stringify(seen)).toBeGreaterThan(3);
  });
});
