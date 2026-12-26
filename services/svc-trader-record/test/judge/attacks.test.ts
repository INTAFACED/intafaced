import { describe, expect, it } from 'vitest';
import { assess } from '../support/assess.js';
import { attacks, coinFee } from '../support/attacks.js';
import { amountOf, compare } from '../support/truth.js';

/** The same attacks as in `test/e2e/attacks.test.ts`, without a server. */
describe('how an early version came to sign wrong files', () => {
  it.each(attacks().map((a) => [a.name, a] as const))('%s', async (_, { accounts, honest, address, from }) => {
    const asked = accounts.find((a) => a.address === address)!;
    for (const start of from === undefined ? [null] : [null, from]) {
      const { verdict } = await assess(asked, start, accounts);
      expect(verdict.signable).toBe(false);
    }
    // With nothing wrong all of them get a signature. (Whoever paid the one with the false list does not: the two contradict each other.)
    for (const person of honest) {
      const { verdict } = await assess(person, null, honest);
      expect(verdict.checks.filter((c) => c.outcome !== 'passed')).toEqual([]);
    }
  });

  it('6-15: a fee taken in the coin is counted once', async () => {
    const trader = coinFee('c015');
    const assessed = await assess(trader.account(), null);
    expect(compare(assessed, trader)).toEqual({ wrong: [], stated: [] });
    // In coins: 10 bought, 0.007 taken as the fee, 9.99 sold. In dollars: 200 paid and 199.80 got, less the fee of the sale.
    const hype = ['bought', 'sold', 'coin_venue_fees', 'end'].map((line) => amountOf(assessed.result, 'HYPE', line));
    expect(hype).toEqual(['10', '-9.99', '-0.007', '0.003']);
    expect([amountOf(assessed.result, 'USDC', 'paid_for_coins'), amountOf(assessed.result, 'USDC', 'got_for_coins')]).toEqual([
      '-200',
      '199.8',
    ]);
  });
});
