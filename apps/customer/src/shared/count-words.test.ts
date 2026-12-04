// Every count the trading desk shows with a noun says it in the shown language's plural form: "1 open order",
// "2 positions", never "1 open orders". A count with a noun is a plural message in its copy
// file ({ one: '{count} order', other: '{count} orders' }, which defineCopy hands to Intl.PluralRules), never a
// sentence with "{n} orders" in it.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The desk: the perp and spot desks and the panels they show. */
const DESK = [
  'screens/trade/futures',
  'screens/trade/perps',
  'screens/trade/desk',
  'features/trade/venue',
  'features/trade/orders',
  'features/trade/positions',
  'features/trade/risk',
  'features/trade/account',
];

/** A string literal, with the plural form it is written for when it is one ("one: '…'"). */
const LITERAL = /(?<![\w])(?:(zero|one|two|few|many|other)\s*:\s*)?(['`"])((?:\\.|(?!\2).)*)\2/g;
/** "{count} orders", "{n} open orders", "{days} days": a count placeholder followed by a plural noun. */
const COUNT_NOUN = /\{(\w+)\}\s+(?:(?:open|closed|more|newest|latest|money|liquidation|significant|balance|reduce-only)\s+)?([a-z]+s)\b/g;
/** Units said the same for one and many. */
const SAME_EITHER_WAY = new Set(['bps']);
/** A placeholder that carries a count. */
const countLike = (name: string) => ['n', 'count', 'max', 'min', 'left', 'parts'].includes(name) || /(s|Count)$/.test(name);

function bareCounts(source: string): string[] {
  const found: string[] = [];
  for (const literal of source.matchAll(LITERAL)) {
    if (literal[1]) continue; // a form of a plural message
    for (const hit of (literal[3] ?? '').matchAll(COUNT_NOUN)) {
      if (countLike(hit[1]!) && !SAME_EITHER_WAY.has(hit[2]!)) found.push(hit[0]);
    }
  }
  return found;
}

function productFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return productFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|testkit)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('the desk says each count with its noun in the plural form the count needs', () => {
  it('finds the past mistake: the line under Flatten everything said "cancels your {orders} open orders"', () => {
    const past = `'Flatten how':\n    'Hold 0.65 s: cancels your {orders} open orders and closes your {positions} positions reduce-only at market.',`;
    expect(bareCounts(past)).toEqual(['{orders} open orders', '{positions} positions']);
    expect(bareCounts(`'Cancel all done': 'Cancelled {count} orders.',`)).toEqual(['{count} orders']);
  });

  it('passes a plural message and a word that is not a count', () => {
    expect(bareCounts(`'Open orders': { one: '{count} open order', other: '{count} open orders' },`)).toEqual([]);
    expect(bareCounts(`'Spread': '{spread} ({bps} bps)', 'Stale': '{venue} reports the feed stale',`)).toEqual([]);
  });

  it('has no desk copy with a bare "{n} orders": write it as { one, other } with {count}', () => {
    const offenders = DESK.flatMap((dir) => productFiles(join(src, dir))).flatMap((path) =>
      bareCounts(readFileSync(path, 'utf8')).map((hit) => `${relative(src, path)}: ${hit}`),
    );
    expect(offenders).toEqual([]);
  });
});
