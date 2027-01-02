// @vitest-environment happy-dom
/** What all open trades put at risk, said only as far as it is known. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../../base/known';
import type { Account, Danger, Known, Market, Order, Owned, Plug, Position, Quote, WhatIf } from '../../../plug';
import { Engine, Shell } from '../core';
import { PortfolioRisk } from './PortfolioRisk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 0 });
const market = (base: string, more: Partial<Market> = {}) =>
  partial<Market>({ id: `${base}-PERP`, base, quote: 'USDC', kind: 'perp', open: true, priceStep: () => '0.1', ...more });
const trade = (base: string, more: Partial<Position>) =>
  partial<Position>({
    market: `${base}-PERP`,
    side: 'long',
    size: '1',
    entry: '100',
    mark: '100',
    value: '100',
    profit: '0',
    margin: '10',
    leverage: '10',
    marginMode: 'cross',
    liquidation: '80',
    room: '0.2',
    stop: null,
    target: null,
    guards: [],
    guardsRead: 'known',
    openedAt: 0,
    ...more,
  });
const stopped = (at: string, ahead: string | null, covers = '1'): Partial<Position> => ({
  stop: { orderId: 'TEST', trigger: at, result: ahead, open: ahead, ahead, ...(covers === '1' ? {} : { covers, bare: '0.6' }) } as never,
  guards: [{ orderId: 'TEST', kind: 'stop', trigger: at, covers, state: 'armed', rests: 'exchange' }],
});
const BTC = trade('BTC', { size: '2', value: '200.10', mark: '100.05', ...stopped('95', '-10.005', '1'), room: '0.2004' });
const whole: Position = { ...BTC, guards: [{ ...BTC.guards![0]!, covers: '2' }] };
const SOL = trade('SOL', { side: 'short', value: '100.20', mark: '100.20', liquidation: '102', room: '0.0179' });
const bareSol = partial<Danger>({
  kind: 'no stop',
  market: 'SOL-PERP',
  words: '',
  title: 'SOL has no stop loss',
  cost: '1.801',
  move: '0.0179',
  fix: null,
});
const account = partial<Account>({ equity: '150', free: '40', marginUsed: '45', openProfit: '0', withdrawable: '40' });
const nothing: WhatIf = { equity: '150', change: '-12.341', openProfit: '0', free: '0', positions: [] };

interface Now {
  quotes: Known<Record<string, Quote>>;
  positions: Known<readonly Position[]>;
  account: Known<Account>;
  orders: Known<readonly Order[]>;
  dangers: Known<readonly Danger[]>;
  owned: Known<readonly Owned[]>;
  whatIf: Plug['whatIf'];
  mode: Plug['mode'];
  as: 'person' | 'visitor';
  name: string;
}
const popup = vi.fn(),
  go = vi.fn(),
  review = vi.fn(),
  showMarket = vi.fn();
let root: Root;
const draw = async (now: Partial<Now>, w = 760, h = 207) => {
  const plug = partial<Plug>({
    mode: now.mode ?? 'test',
    who: still(known({ as: now.as ?? 'person', name: now.name ?? 'TEST', blocked: null })),
    markets: still(known([market('BTC'), market('SOL'), market('ETH')])),
    quotes: still(now.quotes ?? known({})),
    positions: still(now.positions ?? known([whole, SOL])),
    account: still(now.account ?? known(account)),
    orders: still(now.orders ?? known<readonly Order[]>([])),
    dangers: still(now.dangers ?? known([bareSol])),
    owned: still(now.owned ?? known<readonly Owned[]>([])),
    whatIf: now.whatIf ?? (() => nothing),
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ popup, go, review, market: 'ETH-PERP' } as never}>
          <PortfolioRisk id="x" market="ETH-PERP" show={showMarket} w={w} h={h} chosen={{}} choose={() => {}} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  return document.body.textContent!;
};
const stat = (name: string) =>
  [...document.querySelectorAll('.riskStat')].find((one) => one.firstChild!.textContent === name)?.lastChild!.textContent;
const row = (id: string) => [...document.querySelectorAll(`tr[data-market="${id}-PERP"] td`)].map((td) => td.textContent!.trim());
beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

test('adds up what is open to the cent, the nearest to its liquidation first', async () => {
  await draw({});
  expect(stat('Gross')).toBe('$300.30 2.01×');
  expect(stat('Net')).toBe('▲ Long $99.90 0.67×');
  expect(stat('Unprotected')).toBe('$100.20 in 1 of 2');
  expect(stat('Nearest liquidation')).toBe('SOL 1.8%');
  expect(stat('Margin used')).toBe('30.0%');
  // A loss is never shown smaller than it is.
  expect(stat('If 1 stop fills')).toBe('−$10.01');
  expect([...document.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-market'))).toEqual(['SOL-PERP', 'BTC-PERP']);
  expect(row('SOL')).toEqual(['SOL▼ Short 10×', '$100.20 0.67×', '⚠ 1.8%', 'No stop loss', '−$1.81 at +1.8%']);
  expect(row('BTC')).toEqual(['BTC▲ Long 10×', '$200.10 1.34×', '20.0%', '95.0 5.0%', '−$10.01 at −5.0%']);
});

// Catches: "If every stop fills" on a second line that is cut off, so the loss at the stops can't be read (intafaced#22414).
test('the totals take the lines they need, and none is cut off', () => {
  const css = readFileSync(path.join(import.meta.dirname, 'portfolio-risk.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/& \.riskTotals(?:\[data-low\])? \{([^}]*)\}/g)].map(([, says]) => says!);
  expect(rules).toHaveLength(2);
  expect(rules[0]).toMatch(/flex-wrap: wrap/);
  for (const says of rules) expect(says).not.toMatch(/(?:^|[\s;])(?:max-)?(?:height|block-size):|overflow/);
});

// Catches: a sum that is rounded by itself and stands a cent beside its own rows (intafaced#21962).
test('the losses at the stops add up to their total as they are written', async () => {
  await draw({ positions: known([whole, trade('SOL', stopped('95', '-5.005'))]), dangers: known([]) });
  expect([row('BTC')[4], row('SOL')[4]]).toEqual(['−$10.01 at −5.0%', '−$5.01 at −5.0%']);
  expect(stat('If every stop fills')).toBe('−$15.02');
});

// Catches: a trade that looks protected, although most of it can go, its stop comes too late, or the engine doesn't trust it.
test.each([
  ['a part', trade('SOL', { ...stopped('95', null, '0.4') }), [], '40% covered', '$60.00 in 1 of 1'],
  [
    'after the liquidation',
    trade('SOL', { ...stopped('75', null, '0'), stop: { ...stopped('75', null, '0').stop!, bare: '1' } }),
    [],
    'Late 75.0',
    '$100.00 in 1 of 1',
  ],
  [
    'lost',
    trade('SOL', { guards: [{ orderId: 'T', kind: 'stop', trigger: '95', covers: '1', state: 'lost', rests: 'exchange' }] }),
    [],
    'Lost stop',
    '$100.00 in 1 of 1',
  ],
  ['fired', trade('SOL', { fired: { trigger: '99', done: '0.5', left: '0.5' } }), [], 'Stop loss fired', '$50.00 in 1 of 1'],
  ['doubted by the engine', trade('SOL', stopped('95', '-5')), [bareSol], 'Not certain', ' 1 not certain'],
] as const)('a stop for %s is no protection', async (_, one, dangers, words, sum) => {
  await draw({ positions: known([one]), dangers: known(dangers) });
  expect(row('SOL')[3]).toBe(words);
  expect(stat('Unprotected')).toBe(sum);
  expect(stat('If every stop fills')).toBeUndefined();
});

// Catches: "None" over stops, orders or liquidation prices that nobody could read.
test('what can’t be read is never a zero, and never safe', async () => {
  await draw({
    positions: known([trade('SOL', { guardsRead: 'unknown', liquidation: null, room: null, unread: ['liquidation'] })]),
    dangers: { is: 'loading' },
  });
  expect(stat('Unprotected')).toBe(' 1 not checked');
  expect(stat('Nearest liquidation')).toBe('Unknown');
  expect(row('SOL').slice(2)).toEqual(['Unknown', 'Unknown', 'Unknown']);
  await draw({ positions: known([trade('SOL', { liquidation: null, room: null, noLiquidation: true })]) });
  expect(stat('Nearest liquidation')).toBe('None at size');
});

// Catches: a stop that counts as protection before anybody checked that it holds.
test('a stop isn’t said to hold until the risk reader has answered', async () => {
  await draw({ positions: known([whole]), dangers: { is: 'loading' } });
  expect(stat('Unprotected')).toBe(' 1 not checked');
  expect(stat('If every stop fills')).toBeUndefined();
  await draw({ positions: known([whole]), dangers: known([]) });
  expect(stat('Unprotected')).toBe('None');
  expect(stat('If every stop fills')).toBe('−$10.01');
});

test('figures of a moment ago say so, and no stop, sum of stops or move is told from them', async () => {
  const text = await draw({ positions: { is: 'old', value: [whole, SOL], at: Date.now() - 60_000 } });
  expect(text).toContain('Stops not checked');
  expect(stat('Unprotected')).toBe('Not checked');
  expect(stat('If 1 stop fills')).toBeUndefined();
  expect(row('SOL').slice(3)).toEqual(['Not checked', 'Not checked']);
  expect(row('BTC').slice(3)).toEqual(['Not checked', 'Not checked']);
  expect(text).toContain('Waiting for the newest figures');
  expect(document.querySelector('[aria-label^="Edit"]')).toBeNull();
});

// Catches: a multiple or a share worked out from an account that is no longer the newest.
test('without a fresh account no multiple of it is said', async () => {
  await draw({ account: { is: 'old', value: account, at: 0 } });
  expect(stat('Gross')).toBe('$300.30 ');
  expect(stat('Margin used')).toBeUndefined();
});

test('a missing rate hides only totals that need it, until the rate arrives', async () => {
  const other = trade('xyz:TSLA', { dollar: 'USDH', value: '1000' });
  await draw({ positions: known([whole, other]) });
  expect(stat('Gross')).toBe('Unknown');
  expect(stat('Net')?.trim()).toBe('Unknown');
  expect(stat('Unprotected')).toBe('Unknown in 1 of 2');
  expect(stat('If 1 stop fills')).toBe('−$10.01');
  expect(stat('Missing rate')).toBe('TSLA');
  const guarded = { ...other, ...stopped('95', '-5') };
  await draw({ positions: known([guarded]), account: { is: 'loading' } }, 360, 124);
  expect(stat('Gross')).toBe('Unknown');
  expect(stat('Net')?.trim()).toBe('Unknown');
  expect(stat('If every stop fills')).toBe('Unknown');
  await draw({ positions: known([guarded, SOL]) });
  expect(stat('Unprotected')).toBe('$100.20 in 1 of 2');
  expect(stat('If 1 stop fills')).toBe('Unknown');
  const lists = [{ list: 'xyz', rate: '0.5', equity: '1', free: '1', marginUsed: '0' }];
  await draw({
    positions: known([whole, other]),
    account: known({ ...account, together: { equity: '700.1', free: '1', marginUsed: '0', lists } }),
  });
  expect(stat('Gross')).toBe('$700.10 1.00×');
});

test('orders that would open more are told at their own prices, without the ones that only close', async () => {
  const order = (more: Partial<Order>) =>
    partial<Order>({
      id: 'T',
      market: 'ETH-PERP',
      side: 'buy',
      kind: 'limit',
      size: '3',
      filled: '1',
      price: '50.5',
      trigger: null,
      closesOnly: false,
      ...more,
    });
  await draw({ orders: known([order({}), order({ closesOnly: true }), order({ role: 'stop' }), order({ filled: '3' })]) });
  expect(stat('Waiting to open')).toBe('$101.00 in 1');
  await draw({ orders: known([order({ price: null })]) });
  expect(stat('Waiting to open')).toBe('Value unknown in 1');
});

test('every price at once: what goes by force is named, and the worst of it is the figure', async () => {
  const ends = [{ market: 'SOL-PERP', profit: '-9', ends: 'liquidation' }] as never;
  const asked: string[] = [];
  const text = await draw({
    whatIf: (prices) => {
      asked.push(prices['SOL-PERP']!);
      return { ...nothing, worst: '-20.001', positions: ends };
    },
  });
  expect(asked).toEqual(['90.18', '110.22']);
  expect(text).toContain('−10% at worst −$20.01 liquidates SOL');
  expect(await draw({ whatIf: () => ({ ...nothing, unsure: true }) })).toContain('−10% −$12.35 liquidation possible');
  // One coin without a price would be missing in the sum.
  const coin = partial<Owned>({ market: 'BTC-USDC', asset: 'BTC', size: '1', value: null, stop: null, target: null });
  expect(await draw({ owned: known([coin]) })).toContain('Waiting for the newest figures');
});

test('it leads to a market and to its exits, and sends nothing', async () => {
  await draw({});
  const click = (what: string) => act(async () => document.querySelector<HTMLElement>(what)!.click());
  await click('tr[data-market="SOL-PERP"] .riskMarket');
  expect(showMarket).toHaveBeenCalledWith('SOL-PERP');
  await click('[aria-label^="Edit SOL"]');
  expect(popup).toHaveBeenCalledWith({ edit: SOL });
  expect(review).not.toHaveBeenCalled();
  await draw({ mode: 'watching' });
  expect(document.querySelector('[aria-label^="Edit"]')).toBeNull();
});

// Catches: rows that change places under the pointer between looking and pressing.
test('rows keep their places while the pointer is on them', async () => {
  const order = () => [...document.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-market')![0]);
  await draw({});
  await act(async () => document.querySelector('table')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  const near = known([{ ...whole, room: '0.001' }, SOL]);
  await draw({ positions: near });
  expect(order()).toEqual(['S', 'B']);
  await act(async () =>
    document.querySelector('table')!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })),
  );
  expect(order()).toEqual(['B', 'S']);
});

// Catches: a trade of the account before, while the next one is still being read.
test('another account begins with nothing of the one before', async () => {
  expect(await draw({ name: 'A' })).toContain('SOL');
  const text = await draw({ name: 'B', positions: { is: 'loading' }, account: { is: 'loading' }, dangers: { is: 'loading' } });
  expect(text).toContain('Loading…');
  expect(text).not.toMatch(/SOL|BTC|\$/);
});

test('nothing open, and nobody signed in, each say what they are', async () => {
  expect(await draw({ positions: known([]) })).toMatch(/No open positions.*None.*\$40\.00/);
  expect(await draw({ positions: { is: 'old', value: [], at: 0 } })).toContain('No open positions when last read');
  expect(await draw({ positions: { is: 'unknown', why: 'The service could not be reached. Try again.' } })).toContain(
    'This can’t be read right now',
  );
  const guest = await draw({ as: 'visitor', positions: { is: 'unknown', why: 'Sign in to see it.' } });
  expect(guest).toContain('What your trades can cost you');
  await act(async () => document.querySelector<HTMLElement>('.riskEmpty button')!.click());
  expect(popup).toHaveBeenCalledWith('signIn');
});

test('the smallest box keeps the liquidation and the stop', async () => {
  await draw({}, 340, 117);
  expect(row('SOL')).toEqual(['SOL▼ 10×', '⚠ 1.8%', 'No stop loss']);
  expect(document.querySelector('.riskAll')).toBeNull();
});

// Catches: public market prices under personal account labels or held over after the feed goes old.
test('a visitor can select a public market and sees its current range only while prices are fresh', async () => {
  const quotes = { 'BTC-PERP': partial<Quote>({ volume24h: '1500', mark: '100', low24h: '96', high24h: '109', change24h: '0.02' }) };
  const visitor = { as: 'visitor', positions: { is: 'unknown', why: 'Sign in' } } as const;
  await draw({ ...visitor, quotes: known(quotes) });
  const table = document.querySelector('table[aria-label="Public market ranges"]')!;
  expect(document.body.textContent).toContain('Market ranges · 24h');
  expect(table.textContent).toContain('−4.00%');
  expect(table.textContent).toContain('+9.00%');
  expect(stat('Gross')).toBeUndefined();
  await act(async () => table.querySelector('button')!.click());
  expect(showMarket).toHaveBeenCalledWith('BTC-PERP');
  await draw({ ...visitor, quotes: { is: 'old', value: quotes, at: 0 } });
  expect(document.querySelector('.guestRange')).toBeNull();
});
