// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../shared/api';
import { keepOpening, openingText } from './desk-opening';
import { primeOpeningReads } from './early-reads';

const LISTED = [
  { symbol: 'BTC-PERP', kind: 'perpetual' },
  { symbol: 'ETH-PERP', kind: 'perpetual' },
];

function opened(userId: string | null, search = '') {
  const asked: string[] = [];
  let answerMarkets = () => {};
  const markets = new Promise<Response>((done) => (answerMarkets = () => done(Response.json({ value: LISTED }))));
  const prime: ApiClient['prime'] = (read) => {
    if ('record' in read) return Promise.resolve(null);
    asked.push([read.path, ...Object.values(read.query ?? {})].join(' '));
    return read.path === '/venue/markets' ? markets : Promise.resolve(null);
  };
  const opening = primeOpeningReads({ prime }, { userId, search, firstTime: true });
  const candles = () => asked.filter((one) => /candles/.test(one));
  return { candles, answerMarkets: () => (answerMarkets(), opening) };
}

const left = openingText({
  symbol: 'ETH-PERP',
  charts: [
    { symbol: 'ETH-PERP', interval: '1h', limit: 240 },
    { symbol: 'ETH-PERP', interval: '1h', limit: 240 },
    { symbol: 'SOL-PERP', interval: '1d', limit: 90 },
  ],
});

describe('the first reads of the desk', () => {
  beforeEach(() => localStorage.clear());

  // Catches: a reload whose chart waits for the market list again, or asks for the same candles twice; both draw the right chart, only later or at double the load.
  it('asks for the charts it was left on before the market list answers, each once, and for nothing more after', async () => {
    keepOpening('ann', left);
    const desk = opened('ann');
    expect(desk.candles()).toEqual(['/venue/candles ETH-PERP 1h 240', '/venue/candles SOL-PERP 1d 90']);
    await desk.answerMarkets();
    expect(desk.candles()).toHaveLength(2);
  });

  // Catches: a link to one market that opens with the last market's candles; every symbol in the request is a valid one.
  it('follows the market in the address, on the chart that showed the order market', () => {
    keepOpening('ann', left);
    expect(opened('ann', '?symbol=BTC-PERP').candles()).toEqual(['/venue/candles BTC-PERP 1h 240', '/venue/candles SOL-PERP 1d 90']);
  });

  // Catches: an empty chart after the last market was delisted; the read for the old symbol is well formed and answers with nothing.
  it('asks for the first listed market when the one it was left on is gone', async () => {
    keepOpening('ann', openingText({ symbol: 'OLD-PERP', charts: [{ symbol: 'OLD-PERP', interval: '1h', limit: 240 }] }));
    const desk = opened('ann');
    await desk.answerMarkets();
    expect(desk.candles()).toEqual(['/venue/candles OLD-PERP 1h 240', '/venue/candles BTC-PERP 1h 240']);
  });

  // Catches: one person's markets shown to the next one who signs in on the same device, or a damaged saved text that stops the desk from opening.
  it('keeps one person’s charts from the next one on the same device, and reads past anything unreadable', async () => {
    keepOpening('ann', left);
    keepOpening('cat', '{"symbol":4}');
    for (const other of ['bob', 'cat']) {
      const desk = opened(other);
      expect(desk.candles()).toEqual([]);
      await desk.answerMarkets();
      expect(desk.candles()).toEqual(['/venue/candles BTC-PERP 5m 240']);
    }
  });

  // Catches: a visitor's chart that asks the signed-in address and is refused; both addresses take the same query.
  it('asks a visitor’s chart from the public door', () => {
    keepOpening(null, left);
    expect(opened(null).candles()[0]).toBe('/venue/chart-candles ETH-PERP 1h 240');
  });
});
