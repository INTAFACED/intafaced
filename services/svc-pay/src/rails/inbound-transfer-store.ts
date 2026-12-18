import { getAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { TaggedSql } from '../tagged-sql.js';

/** A transfer deep enough to be final. Shallow ones are never stored: the chain may still drop them. */
export interface FinalInboundTransfer {
  readonly address: Address;
  readonly txHash: Hex;
  readonly logIndex: number;
  readonly from: Address;
  readonly assetId: string;
  readonly amount: Amount;
  readonly blockNumber: bigint;
}

/** Every final transfer to `address` in blocks `scannedFrom`..`scannedTo` is stored. */
export interface DepositScan {
  readonly address: Address;
  readonly scannedFrom: bigint;
  /** Unix milliseconds: a payment created at or after this time is wholly inside the scan. */
  readonly scannedFromTime: number;
  readonly scannedTo: bigint;
}

export interface InboundTransferStore {
  transfersTo(chainId: number, address: Address): Promise<readonly FinalInboundTransfer[]>;
  scanOf(chainId: number, address: Address): Promise<DepositScan | null>;
  /** Transfers are written before the scans that vouch for them, and a scan is replaced only by one that contains it. */
  save(chainId: number, transfers: readonly FinalInboundTransfer[], scans: readonly DepositScan[]): Promise<void>;
}

export class MemoryInboundTransferStore implements InboundTransferStore {
  private readonly transfers = new Map<string, FinalInboundTransfer>();
  private readonly scans = new Map<string, DepositScan>();

  async transfersTo(chainId: number, address: Address): Promise<readonly FinalInboundTransfer[]> {
    const prefix = `${chainId}:${address.toLowerCase()}:`;
    return [...this.transfers.entries()].filter(([key]) => key.startsWith(prefix)).map(([, transfer]) => transfer);
  }

  async scanOf(chainId: number, address: Address): Promise<DepositScan | null> {
    return this.scans.get(`${chainId}:${address.toLowerCase()}`) ?? null;
  }

  async save(chainId: number, transfers: readonly FinalInboundTransfer[], scans: readonly DepositScan[]): Promise<void> {
    for (const t of transfers) {
      const key = `${chainId}:${t.address.toLowerCase()}:${t.txHash.toLowerCase()}:${t.logIndex}`;
      if (!this.transfers.has(key)) this.transfers.set(key, t);
    }
    for (const scan of scans) {
      const key = `${chainId}:${scan.address.toLowerCase()}`;
      const held = this.scans.get(key);
      if (!held || (scan.scannedFrom <= held.scannedFrom && scan.scannedTo >= held.scannedTo)) this.scans.set(key, scan);
    }
  }
}

const TransferRows = z.array(
  z.object({
    address: z.string(),
    tx_hash: z.string(),
    log_index: z.number().int(),
    from_address: z.string(),
    asset_id: z.string(),
    amount: z.string(),
    block_number: z.string(),
  }),
);

const ScanRows = z.array(z.object({ scanned_from: z.string(), scanned_from_ms: z.string(), scanned_to: z.string() }));

export class PostgresInboundTransferStore implements InboundTransferStore {
  constructor(private readonly sql: TaggedSql) {}

  async transfersTo(chainId: number, address: Address): Promise<readonly FinalInboundTransfer[]> {
    const rows = TransferRows.parse(
      await this.sql`
        SELECT address, tx_hash, log_index, from_address, asset_id, amount::text, block_number::text
          FROM pay.crypto_inbound_transfers
         WHERE chain_id = ${chainId} AND address = ${address.toLowerCase()}
      `,
    );
    return rows.map((row) => ({
      address: getAddress(row.address),
      txHash: row.tx_hash as Hex,
      logIndex: row.log_index,
      from: getAddress(row.from_address),
      assetId: row.asset_id,
      amount: parseAmount(row.amount),
      blockNumber: BigInt(row.block_number),
    }));
  }

  async scanOf(chainId: number, address: Address): Promise<DepositScan | null> {
    const [row] = ScanRows.parse(
      await this.sql`
        SELECT scanned_from::text, floor(extract(epoch FROM scanned_from_time) * 1000)::bigint::text AS scanned_from_ms, scanned_to::text
          FROM pay.crypto_deposit_scans
         WHERE chain_id = ${chainId} AND address = ${address.toLowerCase()}
      `,
    );
    if (!row) return null;
    return {
      address,
      scannedFrom: BigInt(row.scanned_from),
      scannedFromTime: Number(row.scanned_from_ms),
      scannedTo: BigInt(row.scanned_to),
    };
  }

  async save(chainId: number, transfers: readonly FinalInboundTransfer[], scans: readonly DepositScan[]): Promise<void> {
    if (transfers.length > 0) {
      const rows = transfers.map((t) => ({
        address: t.address.toLowerCase(),
        tx_hash: t.txHash.toLowerCase(),
        log_index: t.logIndex,
        from_address: t.from.toLowerCase(),
        asset_id: t.assetId,
        amount: formatAmount(t.amount),
        block_number: t.blockNumber.toString(),
      }));
      await this.sql`
        INSERT INTO pay.crypto_inbound_transfers (chain_id, address, tx_hash, log_index, from_address, asset_id, amount, block_number)
        SELECT ${chainId}::integer, r.address, r.tx_hash, r.log_index, r.from_address, r.asset_id, r.amount, r.block_number
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb)
            AS r(address text, tx_hash text, log_index integer, from_address text, asset_id text, amount numeric, block_number bigint)
        ON CONFLICT DO NOTHING
      `;
    }
    if (scans.length > 0) {
      const rows = scans.map((s) => ({
        address: s.address.toLowerCase(),
        scanned_from: s.scannedFrom.toString(),
        scanned_from_time: new Date(s.scannedFromTime).toISOString(),
        scanned_to: s.scannedTo.toString(),
      }));
      await this.sql`
        INSERT INTO pay.crypto_deposit_scans AS held (chain_id, address, scanned_from, scanned_from_time, scanned_to)
        SELECT ${chainId}::integer, r.address, r.scanned_from, r.scanned_from_time, r.scanned_to
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb)
            AS r(address text, scanned_from bigint, scanned_from_time timestamptz, scanned_to bigint)
         ORDER BY r.address
        ON CONFLICT (chain_id, address) DO UPDATE
          SET scanned_from = EXCLUDED.scanned_from,
              scanned_from_time = EXCLUDED.scanned_from_time,
              scanned_to = EXCLUDED.scanned_to,
              updated_at = now()
        WHERE EXCLUDED.scanned_from <= held.scanned_from AND EXCLUDED.scanned_to >= held.scanned_to
      `;
    }
  }
}
