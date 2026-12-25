import { expect, it } from 'vitest';
import { Exchange, type Held, type Kind } from '../../../customer/src/next/night/storm.testkit';
import { parse } from '../../../customer/src/next/night/sums';
import { dollars, haveOf } from './have';

const held = (id: string, size: number, mark: number, entry: number, own: number | null): Held => ({
  id,
  size,
  mark,
  entry,
  leverage: 10,
  shared: own === null,
  own: own ?? 0,
  funding: 0,
  book: [],
});
/** `usdc`: what the exchange says lies beside the lists. The reader takes the whole open profit out of that figure, whatever kind of account it is. */
function money(kind: Kind, usdc: string, cash: Record<string, number>, all: Held[]) {
  const x = new Exchange(kind);
  x.cash = cash;
  x.held = all;
  const { account, look } = x.reading();
  const profit = all.reduce((sum, one) => sum + parse(String(one.size * (one.mark - one.entry))), 0n);
  return haveOf({ account: { ...account, terms: { ...account.terms, dollars: parse(usdc) - profit } }, look });
}

// Catches: an open profit or loss, or money set apart, that is counted twice or left out.
it('counts each dollar once, also with open profit, money set apart and a second list', () => {
  // 2,400 with 60 lost on ETH, 100 with 40 won on BTC, 30 for GOLD, and 50.25 beside them.
  const all = [held('ETH', 1.5, 3000, 3040, null), held('BTC', 0.05, 88000, 87200, 100), held('xyz:GOLD', 1, 200, 200, 30)];
  expect(money('person', '50.25', { '': 2400 }, all).total).toBe('$2,560.25');
  const other = money('person', '50.25', { '': 2400 }, [...all, held('cash:TSLA', 1, 100, 100, 20)]);
  expect(other.total).toBe('$2,560.25');
  expect(other.notes).toContain('Not counted: 20 USDT on the list cash.');
});
it('takes the one balance of an account that shares its money as it is', () => {
  expect(
    money('one for all', '2380', { USDC: 2400 }, [held('ETH', 1.5, 3000, 3040, null), held('BTC', 0.05, 88000, 87200, null)]).total,
  ).toBe('$2,380.00');
});
it('rounds down, and a loss never looks smaller', () => {
  expect(['0.019', '-0.011', '1234567.899', '0'].map((one) => dollars(parse(one)))).toEqual(['$0.01', '−$0.02', '$1,234,567.89', '$0.00']);
});
