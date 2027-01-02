// @vitest-environment happy-dom
/**
 * The same order typed in the desk's Search and built on its ticket goes out with the same leverage and margin. TEST markets and money.
 */
import './no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Account, Draft, Known, Live, Market, Plug, Position, Preview, Quote, Said, Setting, Who } from '../../plug';
import { describe as wordsOf, meaning } from '../../base/command/words';
import { Engine, Shell } from './core';
import { useDeskReader } from './look-up';
import { useMargins } from './margins';
import { usePlan } from './parts/plan';
import { useTicketOptions } from './parts/Preferences';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const market = (base: string, more: Partial<Market> = {}): Market => ({
  id: `${base}-PERP`,
  base,
  quote: 'USDC',
  name: null,
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 40,
  sizeStep: '0.01',
  priceStep: () => '0.01',
  minValue: '10',
  ...more,
});
type Open = Extract<Draft, { do: 'open' }>;
const typed = (more: Partial<Open> = {}): Open => ({
  do: 'open',
  market: 'ETH-PERP',
  side: 'long',
  size: { in: 'quote', amount: '300' },
  kind: 'market',
  stop: '2930',
  target: 'none',
  ...more,
});
/** As the browser keeps it: whoever asks gets a reader of its own, which looks into the storage once. */
function kept<T>(name: string, first: T): Live<T> & { set(next: T): void } {
  const raw = localStorage.getItem(name);
  let now: Known<T> = { is: 'known', value: raw === null ? first : (JSON.parse(raw) as T), at: 0 };
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch(run) {
      watchers.add(run);
      return () => void watchers.delete(run);
    },
    set(value) {
      now = { is: 'known', value, at: 0 };
      localStorage.setItem(name, JSON.stringify(value));
      for (const run of watchers) run();
    },
  };
}

let root: Root, says: Draft | null, problems: Said['problems'], positions: Position[], markets: Market[], setting: Setting | null;
let search: Plug,
  options: ReturnType<typeof useTicketOptions>,
  margins: Record<string, ReturnType<typeof useMargins>>,
  plans: Record<string, ReturnType<typeof usePlan>>;
const Search = () => ((search = useDeskReader().reader), null);
const Defaults = () => ((options = useTicketOptions()), null);
const Ticket = ({ m }: { m: Market }) => ((margins[m.id] = useMargins(m.id)), (plans[m.id] = usePlan(m)), null);

async function desk(standing?: Known<readonly Position[]>) {
  const plug = partial<Plug>({
    mode: 'test',
    who: live(partial<Who>({ as: 'person', name: 'TEST', blocked: null })),
    markets: live(markets),
    quote: () => live(partial<Quote>({ mark: '3000', last: '3000', bid: '2999.9', ask: '3000.1' })),
    account: live(partial<Account>({ equity: '10000', free: '10000', marginUsed: '0' })),
    positions: standing ? { read: () => standing, watch: () => () => {} } : live(positions),
    orders: live([]),
    holds: live([]),
    ...(setting ? { setting: () => live(setting!) } : {}),
    kept,
    preview: () => partial<Preview>({ problems: [], size: '0.1', value: '300' }),
    say: () => ({ draft: says, parts: [], problems, next: [] }),
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: 'ETH-PERP', limit: null, accepted: null, instruction: null } as never}>
          <Search />
          <Defaults />
          {markets.map((m) => (
            <Ticket key={m.id} m={m} />
          ))}
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
}
/** What Search would hand to the review. */
const line = (draft: Draft | null = typed()): Said => ((says = draft), search.say('long eth $300 stop 2930', null));
const terms = (d: Draft | null) => (d?.do === 'open' || d?.do === 'ladder' ? [d.leverage, d.marginMode] : null);
/** What the ticket hands to it. */
const ticket = (id = 'ETH-PERP') => terms(plans[id]!.draft);

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  [says, problems, positions, setting] = [null, [], [], { leverage: '20', marginMode: 'cross' }];
  markets = [market('ETH'), market('SOL')];
  [margins, plans] = [{}, {}];
});
afterEach(() => act(async () => root.unmount()));

// Catches: Search and the ticket preparing the same order with different settings.
test('an order from Search takes the leverage that the ticket shows, before and after somebody picks another', async () => {
  await desk();
  expect(plans['ETH-PERP']!.lev).toBe('1');
  expect(terms(line().draft)![0]).toBe('1');
  await act(async () => margins['ETH-PERP']!.pick({ leverage: '3', marginMode: 'isolated' }));
  expect(ticket()).toEqual(['3', 'isolated']);
  expect(terms(line().draft)).toEqual(['3', 'isolated']);
});

// Catches: $432 written at 1×, and a new default in the settings that made the same order one of 10×.
test('another default leverage waits for the next order, and the one being written keeps its own', async () => {
  await desk();
  await act(async () => plans['ETH-PERP']!.sizeTo('432'));
  await act(async () => options[1]({ ...options[0], leverage: '10' }));
  expect(plans['ETH-PERP']!.lev).toBe('1');
  expect(ticket()![0]).toBe('1');
  // Nothing is written in the other one.
  expect(plans['SOL-PERP']!.lev).toBe('10');
  await act(async () => plans['ETH-PERP']!.sizeTo(''));
  expect(plans['ETH-PERP']!.lev).toBe('10');
});

test('the pick of one market never reaches another, and a market gets no more than it takes', async () => {
  markets = [market('ETH'), market('SOL', { maxLeverage: 3, isolatedOnly: true })];
  await desk();
  await act(async () => margins['ETH-PERP']!.pick({ leverage: '7', marginMode: 'cross' }));
  expect(terms(line(typed({ market: 'SOL-PERP' })).draft)).toEqual(['1', 'isolated']);
  await act(async () => margins['SOL-PERP']!.pick({ leverage: '9', marginMode: 'cross' }));
  expect(ticket('SOL-PERP')).toEqual(['3', 'isolated']);
  expect(terms(line(typed({ market: 'SOL-PERP' })).draft)).toEqual(['3', 'isolated']);
});

// Catches: a default changed in Settings that an open ticket, or Search, only hears of after a reload.
test('a new default leverage reaches the open ticket and Search at once', async () => {
  await desk();
  await act(async () => options[1]({ ...options[0], leverage: '5' }));
  expect(plans['ETH-PERP']!.lev).toBe('5');
  expect(terms(line().draft)![0]).toBe('5');
});

test('what the words say themselves is never replaced', async () => {
  await desk();
  await act(async () => margins['ETH-PERP']!.pick({ leverage: '3', marginMode: 'isolated' }));
  expect(terms(line(typed({ leverage: '10' })).draft)).toEqual(['10', 'isolated']);
  expect(terms(line(typed({ leverage: '10', marginMode: 'cross' })).draft)).toEqual(['10', 'cross']);
});

// Catches: an order that adds to a trade and changes its leverage with it, or is refused for a leverage nobody named.
test('where a trade is open its own leverage and margin stay', async () => {
  positions = [partial<Position>({ market: 'ETH-PERP', side: 'long', size: '1', entry: '3000', leverage: '20', marginMode: 'cross' })];
  await desk();
  await act(async () => margins['ETH-PERP']!.pick({ leverage: '3', marginMode: 'isolated' }));
  expect(plans['ETH-PERP']!.lev).toBe('20');
  for (const side of ['long', 'short'] as const) expect(line(typed({ side })).draft).toEqual(typed({ side }));
});

test('only an order that opens a futures trade gets them', async () => {
  markets = [market('ETH', { kind: 'spot', maxLeverage: null })];
  await desk();
  const others: (Draft | null)[] = [
    typed(),
    { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' },
    { do: 'flip', market: 'ETH-PERP' },
    { do: 'leverage', market: 'ETH-PERP', leverage: '4', marginMode: 'cross' },
    null,
  ];
  for (const one of others) expect(line(one).draft).toEqual(one);
});

// Catches: a line that can be reviewed before the most this market allows is read. The ticket waits then, and so does Search.
test('while the rules of the market are not read, Search waits for them as the ticket does', async () => {
  markets = [market('ETH', { maxLeverage: null, unread: ['maxLeverage'] })];
  await desk();
  expect(plans['ETH-PERP']!.issue).toBe('Waiting for market rules');
  expect(line().draft).toEqual(typed());
  expect(line().problems).toMatchObject([{ field: 'leverage', words: 'Waiting for market rules.', weight: 'stops', reading: true }]);
  // Somebody who named one doesn't need the desk's.
  expect(line(typed({ leverage: '2' })).problems).toEqual([]);
});

// Catches: Enter on a line whose margin turned from cross to isolated in the same moment.
test('the line names what it goes out with, and another margin is another order', async () => {
  await desk();
  await act(async () => margins['ETH-PERP']!.pick({ leverage: '3', marginMode: 'cross' }));
  const was = line().draft!;
  expect(wordsOf(was, new Map(markets.map((m) => [m.id, m])), (m) => m.base).note).toBe('at market · stop 2,930.00 · 3× cross');
  await act(async () => margins['ETH-PERP']!.pick({ marginMode: 'isolated' }));
  expect(meaning(line().draft)).not.toBe(meaning(was));
});

// Catches: a clean browser showing the exchange's margin on the ticket but leaving it off the line.
test('a fresh profile uses the exchange mode, never its leverage, until this market has its own pick', async () => {
  setting = { leverage: '20', marginMode: 'isolated' };
  await desk();
  expect(ticket()).toEqual(['1', 'isolated']);
  expect(terms(line().draft)).toEqual(ticket());
  await act(async () => margins['ETH-PERP']!.pick({ leverage: '4', marginMode: 'cross' }));
  expect(terms(line().draft)).toEqual(['4', 'cross']);
  expect(terms(line(typed({ market: 'SOL-PERP' })).draft)).toEqual(['1', 'isolated']);
});

// Catches: applying a new leverage to an existing trade while the account is still loading.
for (const snapshot of [{ is: 'loading' }, { is: 'old', value: [], at: 0 }, { is: 'unknown', why: 'offline' }] as const) {
  test(`a ${snapshot.is} position list cannot make Search or the ticket treat the market as flat`, async () => {
    await desk(snapshot);
    expect(plans['ETH-PERP']!.issue).toBe('Waiting for open trades');
    const answer = line();
    expect(answer.draft).toEqual(typed());
    expect(answer.problems).toMatchObject([{ weight: 'stops', reading: true }]);
  });
}

// Catches: a market with no leverage limit being treated as a 1× market while its rules load.
test('no default until the target has a known cap', async () => {
  markets = [market('ETH', { maxLeverage: null })];
  await desk();
  expect(plans['ETH-PERP']!.issue).toBe('Waiting for market rules');
  expect(line().problems).toMatchObject([{ weight: 'stops', reading: true }]);
});
