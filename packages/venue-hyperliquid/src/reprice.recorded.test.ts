import fs from 'node:fs';
import { abs, add, mul, parseAmount as a, sub } from '@intafaced/ledger-client/money';
import { describe, expect, it } from 'vitest';
import { marginTablesOf, marginTiersOf } from './margin.js';
import { atMarks } from './reprice.js';
import { arr, obj, str, type Json } from './wire-json.js';

type Fields = { [key: string]: Json };
interface Recorded {
  readonly meta: { readonly marginTables: Json; readonly universe: readonly Fields[] };
  readonly accounts: readonly { readonly userAbstraction: string; readonly clearinghouseState: Fields }[];
}
// Real accounts on Hyperliquid's test network, with two to seven positions each, shared and on their own money, long and short.
const recorded: Recorded = JSON.parse(fs.readFileSync(new URL('./fixtures/liquidation-positions.json', import.meta.url), 'utf8'));
const tables = marginTablesOf(recorded.meta.marginTables);
const tiers = new Map(recorded.meta.universe.map((market) => [str(market.name, 'name'), marginTiersOf(market, tables)]));
const states = (isOne: boolean) =>
  recorded.accounts
    .filter(({ userAbstraction }) => (userAbstraction === 'unifiedAccount') === isOne)
    .map(({ clearinghouseState }) => clearinghouseState);

const positions = (state: Fields) => arr(state.assetPositions, 'positions').map((one) => obj(obj(one, 'one').position, 'position'));
const of = (fields: Json | undefined, name: string) => a(str(obj(fields, 'fields')[name], name));
const marksOf = (state: Fields) =>
  new Map(positions(state).map((p) => [str(p.coin, 'coin'), (of(p, 'positionValue') * 10n ** 18n) / abs(of(p, 'szi'))] as const));
const written = (amount: bigint) =>
  `${amount < 0n ? '-' : ''}${abs(amount) / 10n ** 18n}.${String(abs(amount) % 10n ** 18n).padStart(18, '0')}`;
const at = (state: Fields, marks: ReadonlyMap<string, bigint>, orders: readonly Fields[] = []) =>
  atMarks(state, {
    markOf: (coin) => (marks.has(coin) ? written(marks.get(coin)!) : undefined),
    tiersOf: (coin) => tiers.get(coin) ?? null,
    orders,
  });
/** Every figure of an account, to a hundred-thousandth of a dollar, and its liquidation prices to five digits. */
const figures = (state: Fields | null) => {
  if (state === null) return null;
  const near = (text: Json | undefined) => (typeof text === 'string' ? Number(text).toFixed(4) : text);
  const sums = [state.marginSummary, state.crossMarginSummary].map((one) =>
    ['accountValue', 'totalNtlPos', 'totalRawUsd', 'totalMarginUsed'].map((name) => near(obj(one, 'summary')[name])),
  );
  const each = positions(state).map((p) => [
    ...[p.positionValue, p.unrealizedPnl, p.returnOnEquity, p.marginUsed].map(near),
    typeof p.liquidationPx === 'string' ? Number(p.liquidationPx).toPrecision(5) : p.liquidationPx,
  ]);
  return { sums, each, rest: [near(state.crossMaintenanceMarginUsed), near(state.withdrawable)] };
};

// Catches: an equity, a margin or a liquidation price that we worked out and the exchange would not say; no type knows its sums.
describe('an account at other prices', () => {
  it('is what the exchange said of it, at the prices it said it', () => {
    const own = states(false);
    expect(own).toHaveLength(3);
    for (const state of own) expect(figures(at(state, marksOf(state)))).toEqual(figures(state));
  });

  it('is worth more or less by what it holds times the move, and back at the old prices it is what it was', () => {
    for (const state of states(false)) {
      const before = marksOf(state);
      const after = new Map([...before].map(([coin, mark], i) => [coin, (mark * (i % 2 === 0 ? 1_003n : 998n)) / 1_000n]));
      const moved = at(state, after)!;
      const gained = positions(state).reduce((sum, p) => {
        const coin = str(p.coin, 'coin');
        return add(sum, mul(of(p, 'szi'), sub(after.get(coin)!, before.get(coin)!)));
      }, 0n);
      const value = (one: Fields) => of(one.marginSummary, 'accountValue');
      expect(abs(sub(sub(value(moved), value(state)), gained))).toBeLessThan(a('0.00001'));
      expect(figures(moved)).not.toEqual(figures(state));
      expect(figures(at(moved, before))).toEqual(figures(state));
    }
  });

  // Catches: figures of an account whose coins stand behind its positions too, worked out as if they did not.
  it('is not told where the exchange reckons with more than we know, or where a price is missing', () => {
    for (const state of states(true)) expect(at(state, marksOf(state))).toBeNull();
    const [state] = states(false);
    expect(at(state!, new Map([...marksOf(state!)].slice(1)))).toBeNull();
  });

  it('is not told while an order that waits stands against what is held, because that order holds less with every price', () => {
    const state = states(false).at(-1)!;
    const [first] = positions(state);
    const held = { ...state, withdrawable: written(sub(of(state, 'withdrawable'), a('100'))) };
    const order = { coin: first!.coin!, side: of(first, 'szi') > 0n ? 'A' : 'B', reduceOnly: false, isTrigger: false };
    expect(at(held, marksOf(state), [order])).toBeNull();
    expect(at(held, marksOf(state), [{ ...order, side: order.side === 'A' ? 'B' : 'A' }])).not.toBeNull();
  });
});
