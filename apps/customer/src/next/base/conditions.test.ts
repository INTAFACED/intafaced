import { frameWords } from '@intafaced/conditions';
import { describe, expect, it } from 'vitest';
import { goesWords, readCondition } from './conditions.ts';

const marketOf = (word: string): string | null => (['eth', 'btc', 'sol'].includes(word) ? word.toUpperCase() : null);
/** What was understood, and what is left for whoever reads the rest of the line. */
const read = (line: string): string => {
  const x = readCondition(line, 0, marketOf);
  if (!x) return 'about a price';
  const after = line.slice(x.end).trim();
  const words = x.watch ? [x.market, goesWords(x.watch), frameWords(x.watch)].filter(Boolean).join(' ') : `? ${x.problem}`;
  return after ? `${words} | ${after}` : words;
};

describe('a condition as somebody types it', () => {
  // Catches: a level taken for a length, an average on the wrong candles, and an order that is swallowed by the condition before it.
  it.each([
    ['eth rsi goes below 30 on 1h', 'ETH RSI 14 goes below 30 on the 1h close'],
    ['eth rsi closes below 30 on 1h, buy $500', 'ETH RSI 14 goes below 30 on the 1h close | , buy $500'],
    ['eth rsi < 30 on 1h close half', 'ETH RSI 14 goes below 30 on the 1h close | close half'],
    ['eth rsi below 30 on the 4h close, close half', 'ETH RSI 14 goes below 30 on the 4h close | , close half'],
    ['eth rsi below 30 buy $500', 'ETH RSI 14 goes below 30 on the 1h close | buy $500'],
    ['the 4h rsi of btc is above 70', 'BTC RSI 14 goes above 70 on the 4h close'],
    ['btc rsi 7 above 70 15m', 'BTC RSI 7 goes above 70 on the 15m close'],
    ['btc rsi(7) above 70', 'BTC RSI 7 goes above 70 on the 1h close'],
    ['eth 15 min rsi drops to 25', 'ETH RSI 14 goes below 25 on the 15m close'],
    ['eth rsi touches 30 on 5m', 'ETH RSI 14 crosses 30 on 5m, as soon as it happens'],
    ['eth is oversold', 'about a price'],
    ['eth rsi is oversold on the daily', 'ETH RSI 14 goes below 30 on the 1d close'],
    ['stoch rsi of sol above 80', 'SOL StochRSI 14 14 3 3 %K goes above 80 on the 1h close'],
    ['btc crosses the 200 ema on 4h', 'BTC price crosses EMA 200 on the 4h close'],
    ['btc crosses above the 200 ema on 4h, long btc', 'BTC price goes above EMA 200 on the 4h close | , long btc'],
    ['btc closes below the 200-day moving average', 'BTC price goes below MA 200 on the 1d close'],
    ['btc price drops below ema 50 on 1h long 500', 'BTC price goes below EMA 50 on the 1h close | long 500'],
    ['eth 21 ema goes above the 50 ema', 'ETH EMA 21 goes above EMA 50 on the 1h close'],
    ['eth ema 21 crosses ema 50 on 15m', 'ETH EMA 21 crosses EMA 50 on the 15m close'],
    ['btc golden cross', 'BTC MA 50 goes above MA 200 on the 1d close'],
    ['eth macd crosses its signal on 4h', 'ETH MACD 12 26 9 crosses MACD 12 26 9 Signal on the 4h close'],
    ['eth macd goes below zero', 'ETH MACD 12 26 9 goes below 0 on the 1h close'],
    ['eth falls below the lower bollinger band', 'ETH price goes below BB 20 2 Lower on the 1h close'],
    ['eth goes above bollinger 20 2 on 4h', 'ETH price goes above BB 20 2 Upper on the 4h close'],
    ['sol loses vwap on 15m', 'SOL price goes below VWAP 1 on the 15m close'],
    ['btc funding above 0.02%', 'BTC funding goes above 0.02% an hour'],
    ['btc funding goes negative, long btc', 'BTC funding goes below 0% an hour | , long btc'],
    ['btc funding above 0.08% per 8h', 'BTC funding goes above 0.01% an hour'],
    ['btc 8h funding above 0.08%', 'BTC funding goes above 0.01% an hour'],
    ['btc funding above 87.6% a year', 'BTC funding goes above 0.01% an hour'],
    ['btc funding above 10% a year', 'BTC funding goes above 0.0011415525% an hour'],
    ['btc funding above 0.0123456%', 'BTC funding goes above 0.0123456% an hour'],
    ['sol open interest above 1,234,567,890', 'SOL open interest goes above $1,234,567,890'],
    ['sol open interest above 5b', 'SOL open interest goes above $5B'],
    ['sol oi drops below $1.5 billion close half', 'SOL open interest goes below $1.5B | close half'],
    ['eth is up 10% in 24 hours', 'ETH move in 24 hours goes above 10%'],
    ['eth drops 5% in a day, buy $500', 'ETH move in 24 hours goes below −5% | , buy $500'],
  ])('%s', (line, words) => expect(read(line)).toBe(words));

  // Catches: a condition that is kept with a number nobody typed, or on candles nobody follows.
  it.each([
    ['eth rsi', '? When it does what?'],
    ['eth rsi below', '? RSI 14 below what?'],
    ['eth rsi 30', '? Above or below 30?'],
    ['eth rsi below 30 on the 2h', '? It can follow candles of 1m, 5m, 15m, 1h, 4h or 1d, and not of 2h.'],
    ['eth rsi not below 30', '? Only one plain condition. Leave out “not” and “or”.'],
    ['eth rsi crosses the 50 ema', '? RSI 14 and EMA 50 aren’t on one scale. Hold it against a number.'],
    ['eth obv above 100', '? OBV can’t be followed: it depends on where the chart begins.'],
    ['eth rsi wobbles below 30', '? I don’t know “wobbles”.'],
    ['eth moves 10% in a day', '? Up or down?'],
    ['eth rsi 900 below 30', '? That can’t be followed: it looks further back than this timeframe is read.'],
  ])('%s', (line, words) => expect(read(line).split(' | ')[0]).toBe(words));

  // Catches: a line about a price that would be read here since, and lose its candle, its distance or its order.
  it.each([
    'btc closes the hour below 44k, close half',
    'btc drops 5%, close half',
    'btc rises to 47k, long btc 0.1',
    'eth falls to 1,200.50',
  ])('leaves a price to its own reader: %s', (line) => expect(read(line)).toBe('about a price'));
});
