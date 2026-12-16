import { describe, expect, it } from 'vitest';
import { besideArrow, num } from './figures';
import { marketCoin, marketName, sharedNames, venueNote } from './market-name';

// Catches: the same value drawn four ways on one screen, an amount of USDC under a dollar sign's rounding, a small holding
// read as 0, and a market shown by its venue's raw code.
describe('one number part', () => {
  it('writes money in cents and never reads some as none', () => {
    expect(['1234.5', '0', '-0.5', '0.004', '0.005'].map((v) => num.money(v))).toEqual(['$1,234.50', '$0.00', '−$0.50', '<$0.01', '$0.01']);
    expect(num.moneyChange('-0.001', '-0.1234')).toBe('−<$0.01 (−12.34%)');
    expect(['1234.5', '0.004', '0'].map((v) => num.cents(v))).toEqual(['1,234.50', '<0.01', '0.00']);
    expect(num.money(null)).toBe('—');
    expect(['0.61725', '0.000001', '-0.000001', '0.5', '0', '1.205', null].map(num.holdingUsd)).toEqual([
      '$0.6173',
      '<$0.0001',
      '−<$0.0001',
      '$0.50',
      '$0.00',
      '$1.21',
      '—',
    ]);
  });

  // Catches: the Money table rounding a balance up or displaying a tiny nonzero balance as zero.
  it('shows eight places at most for holdings unless that would erase the holding', () => {
    expect(['836.965650565', '58.72', '13.095918', '0.000000000000000001', '0', null].map(num.holdingAmount)).toEqual([
      '836.96565056',
      '58.72',
      '13.095918',
      '0.000000000000000001',
      '0',
      '—',
    ]);
    expect(num.exact('836.965650565')).toBe('836.965650565');
  });

  // Catches: dropping the minus sign when a price falls by less than half the displayed tick.
  it('keeps the sign on a nonzero price below the display tick', () => {
    const tick = { tickSize: '0.01' };
    expect(['-0.0001', '0', '0.0001'].map((v) => num.marketPrice(tick, v))).toEqual(['−0.0001', '0.00', '0.0001']);
  });

  // Catches: a cheap coin priced in cents, so $0.00001234 reads $0.00 and its price looks like nothing, or a day's traded value
  // written as a 13-digit figure, with its size word lost (2.84 bn reading 2.84) or without its unit (284.50 m, issue 15595);
  // every result is a string, so types pass it.
  it('writes a price in cents from 1 up and in four significant digits below, and a day’s traded value in three digits with its size word and unit', () => {
    expect(['2840000000', '284500000', '999600000', '8100', '1234567890123', '-512300000', null].map((v) => num.volume(v, 'USDC'))).toEqual(
      ['2.84 bn USDC', '285 mn USDC', '1.00 bn USDC', '8,100 USDC', '1.23 tn USDC', '−512 mn USDC', '—'],
    );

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
  it('writes a percentage with two decimals, signed only when it has a direction, and a small rate to four', () => {
    expect([num.percent('0.0275'), num.percent('-0.00001'), num.percent('0'), num.share('0.5333')]).toEqual([
      '+2.75%',
      '−<0.01%',
      '0.00%',
      '53.33%',
    ]);
    expect([num.rate('0.000042'), num.rate('-0.0001'), num.rate('0')]).toEqual(['+0.0042%', '−0.01%', '0.00%']);
  });

  // Catches: a USDC price under a dollar sign, and a change drawn beside its ▲ or ▼ with a sign of its own as well
  // (▲ +$1,847.00 (+3.95%), issue 15595); both are strings, so types pass it.
  it('keeps a USDC price in USDC, and leaves the sign to the arrow', () => {
    expect([num.priceIn('67812.4', 'USDC'), num.priceIn('0.5', 'USDT'), num.priceIn('67812.4', 'USD')]).toEqual([
      '67,812.40 USDC',
      '0.5000 USDT',
      '$67,812.40',
    ]);
    expect([besideArrow(num.moneyChange('1847', '0.0395')), besideArrow(num.moneyChange('-0.001', '-0.1234'))]).toEqual([
      '$1,847.00 (3.95%)',
      '<$0.01 (12.34%)',
    ]);
  });

  // Catches: Coin Y-axis ticks over 1,000 showing non-round 2dp decimals (48,809.00), triangle-signed changes double-signing (▲ +$1,847.00 (+3.95%)),
  // and flat 0.00% being styled as gain; every output is a string or union literal, so types and lint pass them.
  it('rounds axis ticks over 1,000, leaves signs to triangles in num.change, and keeps flat zero neutral (project-state decision PR #4930, project-state decision PR #4936)', () => {
    expect(['48809.00', '48809.60', '999.50', '0.4125', '0', null].map((v) => num.tick(v))).toEqual([
      '48,809',
      '48,810',
      '999.50',
      '0.4125',
      '0',
      '—',
    ]);
    expect(['48809.60', '999.50', '0'].map((v) => num.tickUsd(v))).toEqual(['$48,810', '$999.50', '$0']);
    expect([
      num.change('1847', '0.0395'),
      num.change('-1847', '-0.0395'),
      num.change('0', '0'),
      num.change('0.0001', '0.00001'),
      num.change('-0.0001', '-0.00001'),
      num.change(null, '0.01'),
    ]).toEqual(['▲ $1,847.00 (3.95%)', '▼ $1,847.00 (3.95%)', '$0.00 (0.00%)', '▲ <$0.01 (<0.01%)', '▼ <$0.01 (<0.01%)', '—']);
    expect(['0.0275', '-0.0214', '0', '0.00', '-0.00', null, undefined].map((v) => num.trend(v))).toEqual([
      'gain',
      'loss',
      'flat',
      'flat',
      'flat',
      'flat',
      'flat',
    ]);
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
