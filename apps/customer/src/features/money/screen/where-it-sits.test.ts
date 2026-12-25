import { expect, it } from 'vitest';
import { walletTokens } from './where-it-sits';

// Catches: money that arrived as the token the fast way pays, or on its other network, missing from the wallet and the total.
it('the wallet looks for every coin a withdrawal can arrive as on the network it reads', () => {
  const address = '0x00000000000000000000000000000000000000aa';
  const deposit = { chainId: 421614, token: `0x${'11'.repeat(20)}`, tokenDecimals: 6, address, asset: 'USDC-PERP' };
  const pays = (chainId: number, token: string) => ({ chainId, network: 'TEST chain', token, tokenDecimals: 6 });
  const payouts = [pays(421614, deposit.token), pays(421614, `0x${'22'.repeat(20)}`), pays(84532, `0x${'33'.repeat(20)}`)];
  const on = (chainId: number) =>
    walletTokens(null, { status: 'failed' }, { chainId, deposit, payouts })!.map((token) => [token.symbol, token.address]);
  expect(on(421614)).toEqual([
    ['USDC', deposit.token],
    ['USDC', payouts[1]!.token],
  ]);
  expect(on(84532)).toEqual([['USDC', payouts[2]!.token]]);
});
