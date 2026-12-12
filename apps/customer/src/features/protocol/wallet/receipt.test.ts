import { describe, expect, it } from 'vitest';
import { parseReceipt } from './receipt';
import type { WalletApi } from './WalletProvider';

describe('parseReceipt', () => {
  // Catches: a reverted or unreadable receipt taken as mined, such as by a check that any non-empty status is enough, so a
  // deal is attached to a lock that failed. Types see only `unknown` at the wallet's door; nothing else reads it.
  it('answers success only for 0x1, reverted only for 0x0, and nothing for any other answer', () => {
    expect(parseReceipt({ status: '0x1', blockNumber: '0x10', logs: [] })).toMatchObject({ status: 'success', blockNumber: 16n });
    expect(parseReceipt({ status: '0x0', blockNumber: '0x10' })).toMatchObject({ status: 'reverted', blockNumber: 16n });
    for (const raw of [null, undefined, {}, '0x1', { status: '0x2' }, { status: 1 }, { blockNumber: '0x10' }])
      expect(parseReceipt(raw)).toBeNull();
  });
});

// @ts-expect-error a room reads a receipt by `wallet.receipt`, never raw through `wallet.read`
export const rawReceiptRead = (wallet: WalletApi) => wallet.read('eth_getTransactionReceipt', ['0x1']);
