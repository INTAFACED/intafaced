import { expect, it, vi } from 'vitest';
import type { TransactionReceipt } from 'viem';
import type { AddressTxFact } from '../../explorer/address.js';
import { localFeeReader, localHistory, tracedFee } from './local-fee.js';

const sender = '0x1111111111111111111111111111111111111111';
const vault = '0x420000000000000000000000000000000000001a';
const balance = (n: bigint) => ({ balance: '0x' + n.toString(16) });
const start = 10n ** 25n;
const execution = 11n * 19n;
function changes(cost: bigint, extra: bigint) {
  return {
    pre: { [sender]: balance(start), [vault]: balance(start) },
    post: { [sender]: balance(start - cost), [vault]: balance(start + extra) },
  };
}
const receipt = {
  transactionHash: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  blockHash: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  from: sender,
  status: 'success',
  type: 'eip1559',
  gasUsed: 11n,
  effectiveGasPrice: 19n,
  blockNumber: 2n,
  transactionIndex: 0,
  logs: [],
  logsBloom: '0x',
  to: null,
  contractAddress: null,
  cumulativeGasUsed: 11n,
} satisfies TransactionReceipt;

// Catches: a wallet's execution gas presented as the whole fee or its payment counted twice. Receipts can omit a second charge.
it('balances the exact sender debit against value, execution and the separately collected fee', async () => {
  const request = vi.fn();
  const client = { request, getTransactionReceipt: async () => receipt };
  const read = localFeeReader(client);
  for (const extra of [1n, 233n, 2n ** 64n + 1n]) {
    for (const value of [0n, 39n]) {
      request.mockResolvedValue(changes(execution + extra + value, extra));
      expect(await read(receipt, value)).toBe(execution + extra);
      request.mockResolvedValue(changes(execution + extra, extra));
      expect(await read({ ...receipt, status: 'reverted' }, value)).toBe(execution + extra);
    }
  }
  const reported = { ...receipt, l1Fee: '0x37' };
  expect(await read(reported, 0n)).toBe(execution + 55n);
  expect(await read({ ...receipt, type: 'eip4844' }, 0n)).toBeNull();
  expect(
    tracedFee({ pre: { [sender]: balance(start) }, post: { [sender]: balance(start - execution) } }, { sender, value: 0n, execution }),
  ).toBe(execution);
});

// Catches: a partial or stale trace turning an unverified amount into a fact about the sender.
it('leaves the cost unknown on unavailable or inconsistent evidence and never reuses it across blocks', async () => {
  const trace = changes(execution + 5n, 5n);
  const request = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(trace);
  const getTransactionReceipt = vi.fn().mockResolvedValue(receipt);
  const client = { request, getTransactionReceipt };
  const read = localFeeReader(client);
  expect(await read(receipt, 0n)).toBeNull();
  expect(tracedFee(trace, { sender, value: 1n, execution })).toBeNull();
  expect(tracedFee({ ...trace, pre: {} }, { sender, value: 0n, execution })).toBeNull();
  expect(tracedFee({ ...trace, post: { [sender]: balance(start - execution) } }, { sender, value: 0n, execution })).toBeNull();
  expect(tracedFee(changes(execution - 1n, -1n), { sender, value: 0n, execution })).toBeNull();
  getTransactionReceipt.mockResolvedValueOnce({ ...receipt, blockHash: '0x4321' });
  expect(await read(receipt, 0n)).toBeNull();
  const past = localHistory(client, read);
  const row = {
    hash: receipt.transactionHash,
    blockHash: receipt.blockHash,
    from: sender,
    feeWei: execution,
    checkFee: { value: 0n },
    blockHeight: 2,
    index: 0,
    timestamp: 1,
    to: null,
    status: 'success',
    revertReason: null,
    transfers: [],
    native: [],
  } satisfies AddressTxFact;
  expect((await past(sender, [row]))[0]?.feeWei).toBe(execution + 5n);
  expect((await past(sender, [{ ...row, blockHash: '0x4321' }]))[0]?.feeWei).toBeNull();
  expect((await past(vault, [row]))[0]).toBe(row);
});
