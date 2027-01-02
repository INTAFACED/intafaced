// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import { alsoOf } from '../../base/also.ts';
import { cell } from '../../live/cell.ts';
import type { Also } from '../../plug/also.ts';
import type { Account, Exit, Known, Market, Plug, Position } from '../../plug.ts';
import type { Move } from '../../plug/money.ts';
import type { Leaving } from '../../plug/waits.ts';
import { Engine, type HeadParts } from './engine.ts';
import { drawHead } from './head.ts';
import { Line } from './moment.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeSheet(worth: Plug['worth'], line = new Line()) {
  const plug: Partial<Plug> = {
    account: NOT_YET,
    positions: NOT_YET,
    holdings: NOT_YET,
    orders: NOT_YET,
    quotes: NOT_YET,
    markets: NOT_YET,
    worth,
  };
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } });
  return new Engine(plug as Plug, line);
}

// Catches: Home showing no figure beyond yesterday when only Week is open.
it('scrubs the active week without a sheet header', () => {
  const line = new Line();
  line.reach('week');
  const t = Date.now() - 3 * 86_400_000;
  const week = still({ is: 'known', value: [{ t, v: 1020.5 }], at: Date.now() });
  const worth = vi.fn((range: string) => (range === '1W' ? week : NOT_YET));
  const sheet = makeSheet(worth, line);
  try {
    sheet.head(null, null);
    expect(sheet.worthAtTime(t)).toBe(1020.5);
    expect(worth.mock.calls).toEqual([['1W', 'everything']]);
  } finally {
    sheet.close();
  }
});

// Catches: Glass Home paying for three months of history even though it draws no sheet header.
it('watches worth only while a header is on the sheet, including when headers overlap', () => {
  const active = new Set<string>();
  const worth = vi.fn((range: string) => ({
    read: NOT_YET.read,
    watch: () => {
      active.add(range);
      return () => void active.delete(range);
    },
  }));
  const sheet = makeSheet(worth);
  try {
    expect(worth).not.toHaveBeenCalled();
    sheet.head({} as HeadParts, drawHead);
    sheet.head({} as HeadParts, drawHead);
    expect(worth.mock.calls).toEqual([
      ['3M', 'everything'],
      ['1D', 'everything'],
    ]);
    expect([...active]).toEqual(['3M', '1D']);
    sheet.head(null, null);
    expect(active.size).toBe(0);
    sheet.head({} as HeadParts, drawHead);
    expect(active.size).toBe(2);
  } finally {
    sheet.close();
  }
  expect(active.size).toBe(0);
});

const partial = <T>(some: Partial<T>): T => some as T;
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: 0 }),
  UNREAD = { is: 'unknown', why: 'TEST' } as const;
const trade = (market: string, stop: Partial<Exit> | null, guardsRead: Position['guardsRead'] = 'known') =>
  ({ market, side: 'long', size: '30', entry: '10', mark: '10', value: '300', profit: '0', stop, guardsRead }) as Position;
const stays = (words: string, ...bare: string[]) => partial<Leaving>({ words, bare });

/** The words under the line, for an account with $1,000 (TEST), after each thing that is read. */
function wordsUnder(positions: Known<readonly Position[]>, leaving: Known<Leaving>, beside: Known<Also> = known(alsoOf({}))) {
  let frame: (() => void) | null = null;
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => ((frame = run), 1));
  vi.stubGlobal('cancelAnimationFrame', () => (frame = null));
  const pen: object = new Proxy({}, { get: (_, name) => (name === 'measureText' ? () => ({ width: 20 }) : () => pen), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => new Promise(() => undefined) } });
  const trades = cell(positions),
    alone = cell(leaving),
    also = cell(beside),
    none = still(known([]));
  const plug: Partial<Plug> = {
    account: still(known({ equity: '1000', everything: '1000' } as Account)),
    positions: trades,
    leaving: alone,
    also,
    holdings: none,
    orders: none,
    events: none,
    quotes: still(known({})),
    markets: still(known(['ETH', 'SOL'].map((base) => partial<Market>({ id: `${base}-PERP`, base })))),
    worth: () => NOT_YET,
    change: () => NOT_YET,
    whatIf: () => ({ equity: null, change: '0', openProfit: '0', free: null, positions: [] }),
  };
  const sheet = new Engine(plug as Plug, new Line()),
    words = document.createElement('span'),
    box = () => document.createElement('div'),
    canvas = () => document.createElement('canvas');
  sheet.head({ words, canvas: canvas(), axis: canvas(), tag: box(), rule: box(), veil: box() }, drawHead);
  const draw = (): string => {
    const run = frame;
    frame = null;
    run?.();
    return words.textContent;
  };
  return { trades, alone, also, draw, sheet };
}

// Catches: "Every trade has its stop loss." while the orders are still being read, of somebody whose ETH has none.
it('calls the trades covered only once their stop losses are read, and says so by itself then', () => {
  const at = wordsUnder(known([trade('ETH-PERP', null, 'unknown'), trade('SOL-PERP', { trigger: '100' })]), { is: 'loading' });
  expect(at.draw()).toBe('Reading your stop losses…');
  at.alone.set(UNREAD);
  expect(at.draw()).toBe('Your stop losses can’t be read right now.');
  // Trades that are newer than what is known of leaving them alone.
  at.alone.set(known(stays('')));
  expect(at.draw()).toBe('Your stop losses can’t be read right now.');
  at.trades.set(known([trade('ETH-PERP', null), trade('SOL-PERP', { trigger: '100' })]));
  at.alone.set(known(stays('', 'ETH-PERP')));
  expect(at.draw()).toBe('Don’t leave it alone yet: ETH has no stop loss.');
  at.sheet.close();
});

it('calls every trade covered once all of each is', () => {
  const at = wordsUnder(known([trade('SOL-PERP', { trigger: '100' })]), known(stays('')));
  expect(at.draw()).toBe('Every trade has its stop loss.');
  at.sheet.close();
});

// Catches: "ETH and SOL have no stop loss" of a SOL that has one for a part, once the orders can't be read any more.
it('says of no trade that it has none because the orders stopped being readable', () => {
  const words = 'ETH has no stop loss you can count on. The stop loss on SOL covers only 12 of 30.',
    both = stays(words, 'ETH-PERP', 'SOL-PERP');
  const part = wordsUnder(known([trade('ETH-PERP', null), trade('SOL-PERP', { trigger: '100', covers: '0.4' })]), known(both));
  expect(part.draw()).toBe(`Don’t leave it alone yet. ${words}`);
  part.sheet.close();
  const lost = wordsUnder(known([trade('ETH-PERP', null, 'unknown'), trade('SOL-PERP', null, 'unknown')]), {
    is: 'old',
    value: both,
    at: 0,
  });
  expect(lost.draw()).toBe('Your stop losses can’t be read right now.');
  lost.sheet.close();
});

// Catches: "No trade is open." of somebody with two, while their trades are still being read or can't be.
it.each([
  [{ is: 'loading' }, 'Loading positions…'],
  [UNREAD, 'Your trades can’t be read right now.'],
  [{ is: 'old', value: [], at: 0 }, 'Your trades can’t be read right now.'],
  [known([]), 'No trade is open.'],
] as const)('says that no trade is open only when they were read: %o', (positions, words) => {
  const at = wordsUnder(positions, { is: 'loading' });
  expect(at.draw()).toBe(words);
  at.sheet.close();
});

// Catches: "No trade is open." while an idea of theirs holds one, or while nobody can say whether one does.
it('says that no trade is open only of their own while an idea can hold one', () => {
  const at = wordsUnder(known([]), { is: 'loading' }, known(alsoOf({ runs: UNREAD })));
  expect(at.draw()).toBe('No trade of your own is open. What your ideas trade can’t be read right now.');
  at.also.set(known(alsoOf({ runs: known([]) })));
  expect(at.draw()).toBe('No trade is open.');
  at.sheet.close();
});

// Catches: rent set aside for next month, counted twice when the line is drawn back to yesterday.
it('counts what is only held or set aside where it still is, and what left as gone', () => {
  const t = Date.now() - 86_400_000;
  const sheet = makeSheet(() => NOT_YET);
  const spending = (some: Partial<Move>) => {
    const move = partial<Move>({
      from: { where: 'spending' },
      to: { where: 'outside', address: null },
      startedAt: t + 1,
      endedAt: null,
      ...some,
    });
    Object.assign(sheet, { plug: { money: { moves: still(known([move])) } } });
    return sheet.dollarsAt('spending', 1_000, t);
  };
  try {
    expect(spending({ state: 'moving', amount: '800', waits: '800' })).toBe(1_000);
    expect(spending({ state: 'moving', amount: '4.5', waits: '3' })).toBe(1_001.5);
    expect(spending({ state: 'arrived', amount: '800' })).toBe(1_800);
    expect(spending({ state: 'stopped', amount: '800' })).toBe(1_000);
  } finally {
    sheet.close();
  }
});
