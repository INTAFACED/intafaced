import { describe, expect, it } from 'vitest';
import { isSpam } from './ActivityPanel';

const ME = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const LISTED = '0x00000000000000000000000000000000000a11ce';
const DROP = '0x00000000000000000000000000000000000d7090';
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const row = (n: number, over: Partial<Parameters<typeof isSpam>[0]> = {}) => ({
  chainId: 84532,
  hash: hash(n),
  blockHeight: n,
  blockHash: hash(n + 1000),
  index: 0,
  timestamp: 1_000 + n,
  from: ME,
  to: OTHER,
  status: 'success' as const,
  revertReason: null,
  transfers: [],
  ...over,
});
const token = (address: string) => ({ address, symbol: address === LISTED ? 'TESTA' : 'TESTDROP', decimals: 6 });

describe('wallet activity rows (D-portfolio-wallet-03, RC-dex-protocol-01)', () => {
  const listed = new Set([LISTED]);

  it('calls spam only an unlisted token someone else sent this wallet unasked', () => {
    expect(
      isSpam(row(1, { from: OTHER, transfers: [{ token: token(DROP), from: OTHER, to: ME, amount: '1', direction: 'in' }] }), ME, listed),
    ).toBe(true);
    expect(
      isSpam(row(2, { from: OTHER, transfers: [{ token: token(LISTED), from: OTHER, to: ME, amount: '1', direction: 'in' }] }), ME, listed),
    ).toBe(false);
    expect(isSpam(row(3, { transfers: [{ token: token(DROP), from: ME, to: OTHER, amount: '1', direction: 'out' }] }), ME, listed)).toBe(
      false,
    );
    expect(isSpam(row(4, { from: OTHER }), ME, listed)).toBe(false);
    expect(
      isSpam(row(5, { from: OTHER, transfers: [{ token: token(DROP), from: OTHER, to: ME, amount: '1', direction: 'in' }] }), ME, null),
    ).toBe(false);
  });




});
