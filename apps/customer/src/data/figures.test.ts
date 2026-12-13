import { describe, expect, it } from 'vitest';
import { num } from './figures';
import { marketCoin, marketName, sharedNames, venueNote } from './market-name';

// Catches: the same value drawn four ways on one screen, an amount of USDC under a dollar sign's rounding, a small holding
// read as 0, and a market shown by its venue's raw code.
describe('one number part', () => {
  it('writes money in cents and never reads some as none', () => {
    expect(['1234.5', '0', '-0.5', '0.004', '0.005'].map((v) => num.money(v))).toEqual(['$1,234.50', '$0.00', '−$0.50', '<$0.01', '$0.01']);
    expect(num.moneyChange('-0.001', '-0.1234')).toBe('−<$0.01 (−12.34%)');
    expect(['1234.5', '0.004', '0'].map((v) => num.cents(v))).toEqual(['1,234.50', '<0.01', '0.00']);
    expect(num.money(null)).toBe('—');
  });

  // Catches: a cheap coin priced in cents, so $0.00001234 reads $0.00 and its price looks like nothing, or a day's traded value
  // written as a 13-digit figure or with its size word lost (2.84 bn reading 2.84); every result is a string, so types pass it.
  it('writes a price in cents from 1 up and in four significant digits below, and a day’s traded value with its size word', () => {
    expect(typeof num.sized).toBe('function');
    expect(['2840000000', '512300000', '8100', '999.5', '1234567890123', null].map((v) => num.sized(v))).toEqual([
      '2.84 bn',
      '512.30 m',
      '8.10 k',
      '999.50',
      '1.23 tn',
      '—',
    ]);

    expect(['67812.4', '1', '0.99996', '0.5', '0.00001234567', '0'].map((v) => num.priceUsd(v))).toEqual([
      '$67,812.40',
      '$1.00',
      '$1.00',
      '$0.5000',
      '$0.00001235',
      '$0.00',
    ]);
  });

  // Catches: a list rounding a balance up past what is held, or an order or receipt cut to six places; both are strings, so types pass it.
  it('cuts a coin amount down at six places in a list, and leaves the exact one alone', () => {
    expect(['0.1234569', '1.500000', '0.0000004', '0', '-2.1234567'].map((v) => num.coin(v))).toEqual([
      '0.123456',
      '1.5',
      '<0.000001',
      '0',
      '−2.123456',
    ]);
    expect(num.exact('1234.123456789012345678')).toBe('1,234.123456789012345678');
    expect(num.units('1500000', 6)).toBe('1.5');
    expect(num.units('1', 18)).toBe('0.000000000000000001');
    expect(num.asSent('1100.50')).toBe('1,100.50');
  });

  // Catches: a ratio shown without its times-100, or a small loss shown as 0.00%; both are strings, so types pass it.
  it('writes a percentage with two decimals, signed only when it has a direction, a small rate to four and a large total in short words', () => {
    expect([num.percent('0.0275'), num.percent('-0.00001'), num.percent('0'), num.share('0.5333')]).toEqual([
      '+2.75%',
      '−<0.01%',
      '0.00%',
      '53.33%',
    ]);
    // Catches: a day's volume written in full, or an hourly funding rate rounded to <0.01%, in the search's preview (issue 15401).
    expect([num.total('2840000000'), num.total('412000000'), num.total('999'), num.total(null)]).toEqual([
      '2.84 bn',
      '412.00 m',
      '999.00',
      '—',
    ]);
    expect([num.rate('0.000042'), num.rate('-0.0001'), num.rate('0')]).toEqual(['+0.0042%', '−0.01%', '0.00%']);
  });

  // Catches: two venues’ AAPL-PERP rows reading the same with neither saying which venue holds it; both are strings, so types pass it.
  it('names a market, and the venue of each when two read the same', () => {
    expect(['xyz:AAPL-PERP', 'BTC/USDC', 'BTC/USDT:USDT'].map(marketName)).toEqual(['AAPL-PERP', 'BTC/USDC', 'BTC/USDT:USDT']);
    expect(marketCoin('xyz:AAPL-PERP')).toBe('AAPL');
    expect(['BTC-USDC', 'BTC/USDC', 'BTC-PERP', 'PURR-USDC'].map(marketCoin)).toEqual(['BTC', 'BTC', 'BTC', 'PURR']);
    const shared = sharedNames(['xyz:AAPL-PERP', 'abc:AAPL-PERP', 'BTC-PERP', 'BTC-PERP']);
    expect([venueNote('xyz:AAPL-PERP', shared), venueNote('abc:AAPL-PERP', shared), venueNote('BTC-PERP', shared, 'Hub')]).toEqual([
      'xyz · ',
      'abc · ',
      '',
    ]);
  });
});
