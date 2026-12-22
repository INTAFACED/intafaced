import { describe, expect, it } from 'vitest';
import { expand, wordRefusal } from './saved-words';

const COINS = new Map([
  ['btc', 'BTC'],
  ['bitcoin', 'BTC'],
  ['eth', 'ETH'],
  ['usd coin', 'USDC'],
]);
const SAVED = [
  { word: 'scalp', line: 'long btc risk $200 stop 1% target 2r' },
  { word: 'share', line: 'short btc risk 1% stop 2%' },
  { word: 'coins', line: 'long 0.5 btc stop 3%' },
  { word: 'level', line: 'long btc risk $200 stop 57000' },
  { word: 'here', line: 'long risk $50 stop 1%' },
  { word: 'halve', line: 'close half btc and stop to entry' },
];
const said = (text: string) => {
  const read = expand(text, SAVED, COINS);
  return read && (read.refused ? read.refused : read.text);
};

describe('a saved word', () => {
  // Catches: another amount or market put in the wrong place of a saved order, or in the wrong unit; every line it writes is an order that reads.
  it.each([
    ['scalp', 'long btc risk $200 stop 1% target 2r'],
    ['Scalp eth', 'long eth risk $200 stop 1% target 2r'],
    ['scalp 500', 'long btc risk $500 stop 1% target 2r'],
    ['scalp eth 500', 'long eth risk $500 stop 1% target 2r'],
    ['scalp $1,250 on eth', 'long eth risk $1250 stop 1% target 2r'],
    ['scalp eth 2%', 'long eth risk 2% stop 1% target 2r'],
    ['share 2', 'short btc risk 2% stop 2%'],
    ['share $300', 'short btc risk $300 stop 2%'],
    ['coins eth 2', 'long 2 eth stop 3%'],
    ['level 300', 'long btc risk $300 stop 57000'],
    ['here eth 75', 'long risk $75 stop 1% eth'],
    ['halve eth', 'close half eth and stop to entry'],
  ])('“%s” is %s', (text, line) => {
    expect(said(text)).toBe(line);
  });

  // Catches: a price for one market carried to another, or a word it does not know dropped from an order; both leave an order that reads.
  it.each([
    ['level eth', { why: 'prices', market: 'btc' }],
    ['scalp eth stop 3%', { why: 'extra', said: 'stop 3%' }],
    ['scalp eth 500 now5', { why: 'extra', said: 'now5' }],
    ['halve 500', { why: 'extra', said: '500' }],
  ])('“%s” fills in nothing', (text, refused) => {
    expect(said(text)).toEqual(refused);
  });

  // Catches: a saved word that hides a market or a verb, also one listed after the word was saved.
  it('never stands in for a market or a command', () => {
    const refusal = (word: string, was: string | null = null) => wordRefusal({ word, line: 'long btc $50', was }, SAVED, COINS);
    expect([refusal('eth'), refusal('usd'), refusal('buy'), refusal('risk'), refusal('scalp'), refusal('2x')]).toEqual([
      'market',
      'market',
      'command',
      'command',
      'saved',
      'shape',
    ]);
    expect([refusal('swing'), refusal('scalp', 'scalp')]).toEqual([null, null]);
    expect(expand('scalp', SAVED, new Map([...COINS, ['scalp', 'SCALP']]))).toBeNull();
  });
});
