import { receiptFee } from './transfer';

export interface ReceiptLog {
  address: string;
  topics: string[];
  data: string;
}
export interface ChainReceipt {
  status: 'success' | 'reverted';
  blockNumber: bigint | null;
  logs: readonly ReceiptLog[];
  fee: bigint | null;
}
export type ReadReceipt = (hash: string) => Promise<ChainReceipt | null>;

const isLog = (log: unknown): log is ReceiptLog => {
  const l = log as Partial<ReceiptLog> | null;
  return typeof l?.address === 'string' && typeof l.data === 'string' && Array.isArray(l.topics);
};

export function parseReceipt(raw: unknown): ChainReceipt | null {
  const r = raw as { status?: unknown; blockNumber?: unknown; logs?: unknown } | null | undefined;
  if (r?.status !== '0x1' && r?.status !== '0x0') return null;
  return {
    status: r.status === '0x1' ? 'success' : 'reverted',
    blockNumber: typeof r.blockNumber === 'string' && r.blockNumber ? BigInt(r.blockNumber) : null,
    logs: Array.isArray(r.logs) ? r.logs.filter(isLog) : [],
    fee: receiptFee(raw),
  };
}
