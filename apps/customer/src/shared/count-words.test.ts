// Every count the trading rooms show with a noun says it in the shown language's plural form: "1 open order",
// "2 positions", never "1 open orders". A count with a noun is a plural message in its copy
// file ({ one: '{count} order', other: '{count} orders' }, which defineCopy hands to Intl.PluralRules), never a
// sentence with "{n} orders" in it.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Every trading room: the desk and the rooms outside it (markets, bots, execution, OTC, journal, staking, vaults, news, screener, data downloads). */
const TRADE = ['features/trade/screen', 'features/trade'];

/** A string literal, with the plural form it is written for when it is one ("one: '…'"). */
const LITERAL = /(?<![\w])(?:(zero|one|two|few|many|other)\s*:\s*)?(['`"])((?:\\.|(?!\2).)*)\2/g;
/** "{count} orders", "{n} open spot orders", "{days} days": a count placeholder followed by a plural noun. */
const COUNT_NOUN =
  /\{(\w+)\}\s+(?:(?:open|closed|more|newest|latest|money|liquidation|significant|balance|reduce-only|stored|staking|prior|local|spot)\s+){0,2}([a-z]+s)\b/g;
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

describe('the trading rooms say each count with its noun in the plural form the count needs', () => {
  it('finds the past mistake: the line under Flatten everything said "cancels your {orders} open orders"', () => {
    const past = `'Flatten how':\n    'Hold 0.65 s: cancels your {orders} open orders and closes your {positions} positions reduce-only at market.',`;
    expect(bareCounts(past)).toEqual(['{orders} open orders', '{positions} positions']);
    expect(bareCounts(`'Cancel all done': 'Cancelled {count} orders.',`)).toEqual(['{count} orders']);
    // The rooms outside the desk said "No filter applied. 1 stored items." and "1 days".
    expect(bareCounts(`appliedNone: 'No filter applied. {count} stored items.',`)).toEqual(['{count} stored items']);
    expect(bareCounts(`days: '{n} days',`)).toEqual(['{n} days']);
    expect(bareCounts(`'{n} staking withdrawals wait'`)).toEqual(['{n} staking withdrawals']);
    // Two words before the noun: the spot cancel-all said "1 open spot orders are cancelled".
    expect(bareCounts(`'Cancel spot intro': '{count} open spot orders are cancelled.',`)).toEqual(['{count} open spot orders']);
  });

  it('passes a plural message and a word that is not a count', () => {
    expect(bareCounts(`'Open orders': { one: '{count} open order', other: '{count} open orders' },`)).toEqual([]);
    expect(bareCounts(`'Spread': '{spread} ({bps} bps)', 'Stale': '{venue} reports the feed stale',`)).toEqual([]);
  });

  it('has no trading-room copy with a bare "{n} orders": write it as { one, other } with {count}', () => {
    const offenders = TRADE.flatMap((dir) => productFiles(join(src, dir))).flatMap((path) =>
      bareCounts(readFileSync(path, 'utf8')).map((hit) => `${relative(src, path)}: ${hit}`),
    );
    expect(offenders).toEqual([]);
  });
});
