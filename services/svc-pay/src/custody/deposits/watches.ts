import type { Sql } from 'postgres';
import type { OpenCryptoPayment } from '../../rails/watch-restore.js';
import { depositUserRef } from './service.js';

export async function listIssuedDepositWatches(sql: Sql): Promise<OpenCryptoPayment[]> {
  const rows = await sql<Array<{ user_id: string; asset_id: string; address_index: number; issued_at: Date }>>`
    SELECT user_id, asset_id, address_index, issued_at FROM pay.custody_deposit_addresses ORDER BY issued_at`;
  return rows.map((row) => ({
    paymentId: depositUserRef(row.user_id, row.address_index),
    assetId: row.asset_id,
    createdAt: row.issued_at,
  }));
}
