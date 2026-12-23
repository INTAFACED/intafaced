import { describe, expect, it } from 'vitest';
import { searchAnswerCopy } from './search-answer-copy';
import { answerAsk } from './search-answers';
import { readAsk } from './search-ask';
import { convert, PRICE_LIVE_MS, readable, type CoinPrice, type ConvertSum } from './search-convert';
import type { MarketView } from './search-markets';

const COINS = new Map([
  ...['btc', 'bitcoin', 'btc-perp'].map((word) => [word, 'BTC'] as const),
  ['eth', 'ETH'],
  ['kas', 'KAS'],
  ['1inch', '1INCH'],
  ['bitcoin cash', 'BCH'],
]);
const read = (typed: string) => readAsk(typed, COINS);
const saidAs = (typed: string) => {
  const ask = read(typed);
  if (ask?.verb !== 'convert') return ask?.verb ?? null;
  return ask.sum ? `${ask.sum.amount} ${ask.sum.from.name} > ${ask.sum.to.name}` : `not read: ${ask.unread.join(' ')}`;
};

const NOW = 1_800_000_000_000;
const price = (last: string | null, age = 0): CoinPrice => ({ last, pricedAt: NOW - age });
const sum = (amount: string, from: string, to: string): ConvertSum => {
  const unit = (name: string) => (name === 'USD' ? ({ is: 'dollars', name } as const) : ({ is: 'coin', name } as const));
  return { amount, from: unit(from), to: unit(to) };
};
const worth = (asked: ConvertSum, prices: Record<string, readonly CoinPrice[]>) => {
  const done = convert(asked, (coin) => prices[coin] ?? [], NOW);
  return done.is === 'answer' ? done.amount : done.is;
};

describe('an amount asked for in another currency', () => {
  // Catches: the two sides swapped, "5k usd" read as 5, or an order answered as a sum. Every one of these is a valid reading, so no type sees it.
  it.each([
    ['0.1 btc in usd', '0.1 BTC > USD'],
    ['500 usd in eth', '500 USD > ETH'],
    ['$1,250.50 to Bitcoin Cash', '1250.5 USD > BCH'],
    ['what is 0.1btc in usdc?', '0.1 BTC > USDC'],
    ['5k usd in eth', '5000 USD > ETH'],
    ['5kas in usd', '5 KAS > USD'],
    ['5 1inch in usd', '5 1INCH > USD'],
    ['5 meth in usd', 'not read: meth'],
    ['2 btc in eth', '2 BTC > ETH'],
    ['0.1 zzz in usd', 'not read: zzz'],
    ['500 usd in zzz', 'not read: zzz'],
    ['1,50 btc in usd', 'not read: 1,50'],
    ['$5 btc in eth', null],
    ['5 usd in usdc', null],
    ['0 btc in usd', null],
    ['5 things to know', null],
    ['send 5 btc to usd', null],
    ['buy 500 usd eth', 'buy'],
    ['buy 500 usd in eth', 'buy'],
    ['sell 0.1 btc to usd', 'sell'],
    ['tell me when btc hits 60000 usd', 'alert'],
  ])('%s', (typed, meant) => expect(saidAs(typed)).toBe(meant));

  // Catches: a sum done with floats or the wrong way up, which still gives a believable figure.
  it('is worked out exactly on the price, with one rounding at the last decimal', () => {
    expect(worth(sum('0.1', 'BTC', 'USD'), { BTC: [price('44123')] })).toBe('4412.3');
    expect(worth(sum('123456789.123456789', 'BTC', 'USD'), { BTC: [price('0.000000012345678')] })).toBe('1.524157765432099764');
    expect(worth(sum('500', 'USD', 'ETH'), { ETH: [price('3000')] })).toBe('0.166666666666666667');
    expect(worth(sum('2', 'BTC', 'ETH'), { BTC: [price('60000')], ETH: [price('2400')] })).toBe('50');
    expect([readable('94218.504'), readable('0.000012345678'), readable('1.4653776')]).toEqual(['94218.5', '0.0000123457', '1.46538']);
  });

  // Catches: a figure from a price that has stopped, or nothing shown as zero. A stale price is a valid price, so only this sees it.
  it('gives no figure without a live price', () => {
    const asked = sum('1', 'BTC', 'USD');
    expect(worth(asked, {})).toBe('no price');
    expect(worth(asked, { BTC: [price(null)] })).toBe('no price');
    expect(worth(asked, { BTC: [price('0')] })).toBe('no price');
    expect(worth(asked, { BTC: [{ last: '60000', pricedAt: null }] })).toBe('old price');
    expect(worth(asked, { BTC: [{ last: null, pricedAt: 'reading' }] })).toBe('reading');
    expect(worth(asked, { BTC: [price('60000', PRICE_LIVE_MS)] })).toBe('60000');
    expect(worth(asked, { BTC: [price('60000', PRICE_LIVE_MS + 1)] })).toBe('old price');
    expect(worth(asked, { BTC: [price('60000', PRICE_LIVE_MS + 1), price('61000')] })).toBe('61000');
    expect(worth(sum('1', 'BTC', 'ETH'), { BTC: [price('60000')], ETH: [price('2400', PRICE_LIVE_MS + 1)] })).toBe('old price');
    expect(worth(sum('0.000000000000000001', 'USD', 'BTC'), { BTC: [price('60000')] })).toBe('out of range');
    expect(worth(sum('99999999999999999999', 'BTC', 'USD'), { BTC: [price('60000')] })).toBe('out of range');
  });

  // Catches: the answer handing the desk an order, or an old price that still shows a figure in the window.
  it('answers in one row that only copies, and says why where there is no figure', () => {
    const market = { name: 'BTC-PERP', coin: 'BTC', coinName: 'Bitcoin', quote: 'USDC', ...price('44123') } as MarketView;
    const ask = (typed: string, pricedAt: number) => {
      const asked = read(typed);
      if (asked?.verb !== 'convert') throw new Error(`"${typed}" was not read as a sum`);
      return answerAsk(asked, {
        markets: [],
        account: { connected: false, owner: null, positions: null, orders: null, spotFree: null, hidden: false },
        onFutures: false,
        spotForm: false,
        typed,
        signedIn: false,
        top: [],
        here: null,
        near: () => null,
        pricesOf: (coin) => (coin === 'BTC' ? [{ ...market, pricedAt }] : []),
        now: NOW,
        t: searchAnswerCopy.forLocale('en').t,
      });
    };
    expect(ask('0.1 btc in usd', NOW).rows).toMatchObject([
      { label: '0.1 BTC ≈ 4,412.30 USD', hint: '1 BTC is 44,123.00 USDC on BTC-PERP', act: { do: 'copy', text: '4,412.30 USD' } },
    ]);
    expect(ask('500 usd in btc', NOW).rows[0]!.label).toBe('500 USD ≈ 0.011332 BTC');
    expect(ask('0.1 btc in usd', NOW - PRICE_LIVE_MS - 1)).toMatchObject({
      rows: [],
      note: expect.stringContaining('more than a minute old'),
    });
    expect(ask('0.1 zzz in usd', NOW)).toMatchObject({ rows: [], note: 'No coin here is called “zzz”.' });
  });
});
