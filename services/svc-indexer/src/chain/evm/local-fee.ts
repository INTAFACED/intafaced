import { isHash, type Hex, type PublicClient, type TransactionReceipt } from 'viem';
import { z } from 'zod';
import { feePaid } from '../../explorer/fee-paid.js';
import type { AddressTxFact } from '../../explorer/address.js';

// External: https://specs.optimism.io/protocol/predeploys.html#l1feevault
const L1_VAULT = '0x420000000000000000000000000000000000001a';
const balance = z
  .string()
  .regex(/^0x[0-9a-f]{1,64}$/i)
  .transform(BigInt);
const accounts = z.record(z.string(), z.object({ balance: balance.optional() }));
const changes = z.object({ pre: accounts, post: accounts });

/** Some local nodes execute Base but return an Ethereum receipt. Count only a network charge
 * that also reconciles to this sender's debit, excluding the value they sent. Never use the
 * wallet's block-to-block change: another transaction in that block may have paid it. */
export function tracedFee(
  trace: unknown,
  { sender, value, execution }: { sender: string; value: bigint; execution: bigint },
): bigint | null {
  const read = changes.safeParse(trace);
  if (!read.success) return null;
  const { pre, post } = read.data;
  const from = sender.toLowerCase();
  const before = pre[from]?.balance;
  const after = post[from]?.balance;
  if (before === undefined || after === undefined) return null;
  const was = pre[L1_VAULT]?.balance;
  const now = post[L1_VAULT]?.balance;
  if ((was === undefined) !== (now === undefined)) return null;
  const extra = (now ?? 0n) - (was ?? 0n);
  const total = execution + extra;
  return extra >= 0n && before - after === value + total ? total : null;
}

const options = { tracer: 'prestateTracer', tracerConfig: { diffMode: true, disableCode: true, disableStorage: true } };
type Trace = { Method: 'debug_traceTransaction'; Parameters: [Hex, typeof options]; ReturnType: unknown };
type Reader = Pick<PublicClient, 'request' | 'getTransactionReceipt'>;
export type LocalFee = (receipt: TransactionReceipt, value: bigint) => Promise<bigint | null>;

export function localFeeReader(client: Reader): LocalFee {
  return async (receipt, value) => {
    const execution = feePaid(receipt);
    if (execution === null || ('l1Fee' in receipt && receipt.l1Fee != null)) return execution;
    const hash = receipt.transactionHash;
    try {
      const trace = await client.request<Trace>({
        method: 'debug_traceTransaction',
        params: [hash, options],
      });
      // The trace is selected by transaction, not by block. Reject a re-mined transaction.
      const current = await client.getTransactionReceipt({ hash });
      if (current.blockHash !== receipt.blockHash || current.transactionHash !== hash) return null;
      return tracedFee(trace, { sender: receipt.from, value: receipt.status === 'success' ? value : 0n, execution });
    } catch {
      return null;
    }
  };
}

/** Older projections may contain execution gas alone. Recheck only the sender's such rows,
 * using their original block, while historical state is available. */
export function localHistory(client: Reader, read: LocalFee) {
  const verified = new Map<string, bigint>();
  return async (address: string, rows: AddressTxFact[]): Promise<AddressTxFact[]> => {
    const result: AddressTxFact[] = [];
    for (const row of rows) {
      if (row.from !== address || !row.checkFee) {
        result.push(row);
        continue;
      }
      const key = row.blockHash + row.hash;
      let fee = verified.get(key) ?? null;
      if (fee === null && isHash(row.hash)) {
        try {
          const hash = row.hash;
          const receipt = await client.getTransactionReceipt({ hash });
          if (receipt.blockHash === row.blockHash && receipt.transactionHash === hash && receipt.from.toLowerCase() === address) {
            fee = await read(receipt, row.checkFee.value);
          }
        } catch {
          // The node can prune historical state. A partial fee is not the amount paid.
        }
        if (fee !== null) {
          if (verified.size >= 1024) {
            const oldest = verified.keys().next();
            if (!oldest.done) verified.delete(oldest.value);
          }
          verified.set(key, fee);
        }
      }
      result.push({ ...row, feeWei: fee });
    }
    return result;
  };
}
