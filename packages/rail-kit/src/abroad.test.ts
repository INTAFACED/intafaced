import { describe, expect, it } from 'vitest';
import { agreedText, hundredths, partsOf, priceAbroad, readAgreed, totalOf, wrongIn, type Agreed } from './abroad.js';
import { judgeRate, type RateQuote } from './rates.js';

const E18 = 10n ** 18n;
describe('a bill in another country', () => {
  const code = { amount: '45.50', charge: null, asksTip: false };
  it('adds what the shop adds and a tip, up to a whole hundredth', () => {
    expect(partsOf(code)).toEqual({ bill: 4550n, charge: 0n, tip: 0n });
    expect(partsOf({ ...code, charge: { percent: '10' } })).toEqual({ bill: 4550n, charge: 455n, tip: 0n });
    // 5.55% of 45.50 is 2.52525.
    expect(partsOf({ ...code, charge: { percent: '5.55' } })).toMatchObject({ charge: 253n });
    expect(partsOf({ ...code, charge: { fixed: '2.5' }, asksTip: true }, { tip: '1' })).toEqual({ bill: 4550n, charge: 250n, tip: 100n });
    expect(partsOf({ ...code, amount: null }, { amount: '12' })).toMatchObject({ bill: 1200n });
  });
  it('pays a named amount exactly, and no tip that nobody asked for', () => {
    expect(partsOf(code, { amount: '45.50' })).toBeNull();
    expect(partsOf(code, { tip: '1' })).toBeNull();
    for (const amount of ['', '0', '0.00', '1.234', '1e3', '-1', '1,000', ' 5', '9999999999']) expect(hundredths(amount)).toBeNull();
  });
  it('never costs more than 2% above the rate, and never gives the partner too little', () => {
    // 45.50 at 1.30 is 35. With 2% it is 35.70.
    expect(priceAbroad(4550n, (13n * E18) / 10n)).toEqual({ amount: 35_700_000n, ours: 700_000n });
    // Ten rupees are about 11.1 cents, and no whole cent lies between that and 2% more.
    const tea = priceAbroad(1000n, (899n * E18) / 10n);
    expect(tea).toEqual({ amount: 113_459n, ours: 2_224n });
    for (const perDollar of [(13n * E18) / 10n, 325n * (E18 / 10n), 89_912_345_678_901_234_567n])
      for (let total = 1n; total < 40_000n; total += 37n) {
        const { amount, ours } = priceAbroad(total, perDollar);
        const up = total * 10n ** 22n;
        expect((amount - ours) * perDollar >= up).toBe(true);
        expect(ours >= 0n).toBe(true);
        // At most a millionth of a dollar over, and only where the bill is smaller than that.
        expect((amount - 1n) * perDollar * 10_000n <= up * 10_200n).toBe(true);
      }
  });
});
describe('a rate', () => {
  const now = 1_800_000_000_000;
  const said = (source: string, perDollar: number, ago = 0, origin = source): RateQuote => ({
    source,
    origin,
    perDollar: BigInt(Math.round(perDollar * 1e6)) * 10n ** 12n,
    at: now - ago,
  });
  const why = (quotes: RateQuote[], last: bigint | null = null) => {
    const got = judgeRate(quotes, last, now);
    return 'closed' in got ? got.closed : 'open';
  };
  it('is the middle of two fresh ones of different origin, and as old as the older', () => {
    expect(judgeRate([said('a', 1.3, 2000), said('b', 1.302, 9000)], null, now)).toMatchObject({
      perDollar: 1_301_000_000_000_000_000n,
      at: now - 9000,
    });
  });
  it('is none when one is older than a minute, comes from the same place, or is ahead of its time', () => {
    expect(why([said('a', 1.3), said('b', 1.3, 60_000)])).toBe('open');
    expect(why([said('a', 1.3), said('b', 1.3, 60_001)])).toBe('old');
    expect(why([said('a', 1.3), said('b', 1.3, 0, 'a')])).toBe('old');
    expect(why([said('a', 1.3), said('b', 1.3, -5_001)])).toBe('old');
    expect(why([said('a', 1.3), said('a', 1.3, 1000)])).toBe('old');
    expect(why([said('a', 1.3)])).toBe('old');
  });
  it('closes half a percent apart and after a jump of two percent', () => {
    expect(why([said('a', 1), said('b', 1.005)])).toBe('open');
    expect(why([said('a', 1), said('b', 1.005001)])).toBe('apart');
    expect(why([said('a', 1), said('b', 1), said('c', 1.01)])).toBe('apart');
    expect(why([said('a', 1.02), said('b', 1.02)], E18)).toBe('open');
    expect(why([said('a', 1.020001), said('b', 1.020001)], E18)).toBe('jump');
    expect(why([said('a', 0.98), said('b', 0.98)], E18)).toBe('jump');
  });
});
describe('what somebody said yes to', () => {
  const now = 1_800_000_000_000;
  const from = ['a', 'b'].map((source) => ({ source, origin: source, perDollar: 90n * E18, at: now - 1000 }));
  const rate = { perDollar: 90n * E18, at: now - 1000, from };
  const parts = { bill: 45_000n, charge: 0n, tip: 0n };
  const agreed: Agreed = {
    ...{ code: 'upi://pay?pa=cafe@bank&am=450&tr=T-1', shop: 'Cafe', currency: 'INR', parts, rate },
    price: priceAbroad(totalOf(parts), rate.perDollar),
  };
  it('comes back from its text whole, and no other text is taken for one', () => {
    const text = agreedText(agreed);
    expect(readAgreed(text)).toEqual(agreed);
    for (const other of [text.replace('"450', '"0450'), text + ' ', text.replace('}', ',"more":1}'), '{}', 'x', text.replace('INR', 'IDR')])
      expect(readAgreed(other)).toBeNull();
  });
  it('holds only while every figure follows from the code and the rate', () => {
    expect(wrongIn(agreed, now)).toBeNull();
    const { price } = agreed;
    expect(wrongIn({ ...agreed, price: { ...price, amount: price.amount + 1n } }, now)).toBe('amount');
    expect(wrongIn({ ...agreed, price: { ...price, ours: price.ours + 1n } }, now)).toBe('amount');
    expect(wrongIn({ ...agreed, parts: { ...parts, tip: 100n } }, now)).toBe('amount');
    expect(wrongIn({ ...agreed, parts: { ...parts, bill: 1n } }, now)).toBe('amount');
    expect(wrongIn({ ...agreed, code: agreed.code + '&pa=b@bank' }, now)).toBe('code');
    expect(wrongIn({ ...agreed, currency: 'THB' }, now)).toBe('code');
    expect(wrongIn({ ...agreed, rate: { ...rate, perDollar: 89n * E18 } }, now)).toBe('rate');
    expect(wrongIn({ ...agreed, rate: { ...rate, from: from.slice(1) } }, now)).toBe('rate');
  });
});
