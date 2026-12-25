import { describe, expect, it } from 'vitest';
import { defaultWay, withdrawWays } from './move-flow';

describe('the ways out of the trading account (#16523)', () => {
  const ARBITRUM = 421614;
  const BASE = 84532;
  const token = `0x${'ab'.repeat(20)}`;
  const fast = (chainId: number, network: string, openingFee = '0') => ({
    chainId,
    network,
    token,
    tokenDecimals: 6,
    networkFee: '0.2',
    openingFee,
    sendFee: '0.01',
    arrivalSeconds: 10,
  });
  const terms = (open: ReturnType<typeof fast>[]) => ({
    asset: 'USDC',
    fee: { known: false as const },
    networkFee: { known: true as const, value: '1' },
    arrivalSeconds: 300,
    arrivesOn: { chainId: ARBITRUM, network: 'Arbitrum Sepolia', token, tokenDecimals: 6 },
    fast: open,
  });
  const shows = () => false;
  const phantom = (chainId: number) => chainId === ARBITRUM;

  // Catches: money sent by default to a network its owner can't see, or to another network than the one they know while the usual one is only slower.
  it('takes the fast way on the venue’s own network, the standing one when that is closed, and one the wallet shows when it hides both', () => {
    const both = withdrawWays(terms([fast(ARBITRUM, 'Arbitrum Sepolia'), fast(BASE, 'Base Sepolia')]));
    expect(defaultWay(both, shows).id).toBe(String(ARBITRUM));
    expect(defaultWay(both, phantom).id).toBe(String(BASE));
    const baseOnly = withdrawWays(terms([fast(BASE, 'Base Sepolia')]));
    expect(defaultWay(baseOnly, shows).id).toBe('standing');
    expect(defaultWay(baseOnly, phantom).id).toBe(String(BASE));
    const none = withdrawWays(terms([]));
    expect(defaultWay(none, shows)).toMatchObject({ id: 'standing', arrivalSeconds: 300, fees: { networkFee: { value: '1' } } });
    expect(defaultWay(none, shows).route).toBeUndefined();
    expect(defaultWay(none, phantom).id).toBe('standing');
  });

  // Catches: the one-time dollar left out of what the account pays.
  it('counts the one-time fee on top of the amount and preserves the route fees', () => {
    const [way] = withdrawWays(terms([fast(ARBITRUM, 'Arbitrum Sepolia', '1')]));
    expect(way).toMatchObject({ openingFee: '1', sendFee: '0.01', fees: { fee: { known: true, value: '1.01' } } });
    expect(way!.route).toEqual({ chainId: ARBITRUM, networkFee: '0.2', openingFee: '1' });
  });
});
