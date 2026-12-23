import type { Sql } from 'postgres';
import type {
  PayCustodyDepositReason,
  PayCustodyDepositRecord,
  PayCustodyDepositRecordsInput,
  PayCustodyDepositRecordsReply,
  PayCustodyDepositStatus,
} from '@intafaced/contracts';

interface Row {
  id: string;
  user_id: string;
  asset_id: string;
  network_id: string;
  address: string;
  tx_hash: string;
  output_index: number;
  amount: string;
  confirmations: number;
  confirmations_required: number | null;
  minimum_deposit: string | null;
  status: PayCustodyDepositStatus;
  reason: PayCustodyDepositReason | null;
  detected_at: Date;
  credited_at: Date | null;
  credit_started_at: Date | null;
  reversal_started_at: Date | null;
}

const COLUMNS =
  'id, user_id, asset_id, network_id, address, tx_hash, output_index, amount, confirmations, confirmations_required, minimum_deposit, status, reason, detected_at, credited_at, credit_started_at, reversal_started_at';

function toRecord(row: Row): PayCustodyDepositRecord {
  return {
    id: row.id,
    assetId: row.asset_id,
    networkId: row.network_id,
    address: row.address,
    txHash: row.tx_hash,
    outputIndex: row.output_index,
    amount: row.amount,
    confirmations: row.confirmations,
    confirmationsRequired: row.confirmations_required,
    status: row.status,
    reason: row.reason,
    minimumDeposit: row.minimum_deposit,
    detectedAt: row.detected_at.toISOString(),
    creditedAt: row.credited_at ? row.credited_at.toISOString() : null,
  };
}

export async function custodyDepositRecords(
  sql: Sql,
  input: PayCustodyDepositRecordsInput & { offset: number; limit: number },
): Promise<PayCustodyDepositRecordsReply> {
  const where = sql`user_id = ${input.userId}
    ${input.assetId ? sql`AND asset_id = ${input.assetId}` : sql``}
    ${input.networkId ? sql`AND network_id = ${input.networkId}` : sql``}
    ${input.statuses ? sql`AND status IN ${sql([...input.statuses])}` : sql``}
    ${input.txHash ? sql`AND tx_hash = ${input.txHash.toLowerCase()}` : sql``}
    ${input.address ? sql`AND lower(address) = ${input.address.toLowerCase()}` : sql``}`;
  const [rows, count] = await Promise.all([
    sql<Row[]>`SELECT ${sql.unsafe(COLUMNS)} FROM pay.custody_deposits WHERE ${where}
                ORDER BY detected_at DESC, id LIMIT ${input.limit} OFFSET ${input.offset}`,
    sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM pay.custody_deposits WHERE ${where}`,
  ]);
  return { items: rows.map(toRecord), total: Number(count[0]?.n ?? '0') };
}
