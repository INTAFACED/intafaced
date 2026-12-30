import { getAddress, toHex, type Address } from 'viem';
import { expect, it } from 'vitest';
import { TOKENS } from '../chain/network.js';
import { throughAccount, transferCall } from '../cow/plan.js';
import { homeWithoutUs } from './plans.js';

// Catches: for some wallets the gap for the amount one place too early, so that what a person sends without us is refused or goes to another address
// (#20418).
it('fits the amount into the way home of every wallet, however its address ends', () => {
  const endings = Array.from({ length: 256 }, (_, i) => toHex(i, { size: 1 }).slice(2));
  const wallets = [...endings, 'a5a5', 'a5'.repeat(20), '5a5a', '0a5a'].map((end): Address =>
    getAddress(`0x${end.padStart(40, '38f950e6f0d2bdc265b93600718f358d915541f4')}`),
  );
  const wrong = wallets.filter((wallet) =>
    TOKENS.some(({ address: token }) =>
      [1n, 1_746_000_000n, 2n ** 128n - 1n].some((units) => {
        const { before, after } = homeWithoutUs(token, wallet);
        return `${before}${toHex(units, { size: 32 }).slice(2)}${after}` !== throughAccount([transferCall(token, { to: wallet, units })]);
      }),
    ),
  );
  expect(wrong).toEqual([]);
});
