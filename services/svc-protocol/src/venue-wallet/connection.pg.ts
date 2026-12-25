import type { Sql } from 'postgres';
import { getAddress as toChecksum, type Address } from 'viem';
import type { EmbeddedWalletStore } from '../embedded-wallet/embedded.js';
import { PostgresEmbeddedWalletStore } from '../embedded-wallet/embedded.pg.js';
import {
  venueConnectKey,
  type NewVenueConnection,
  type VenueConnectionRecord,
  type VenueConnectionStore,
  type VenueWalletLookupInput,
  type VenueWalletLookupResult,
} from './connection.js';

type Row = {
  user_id: string;
  chain_id: number;
  address: string;
  connected_at: Date | string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
};

type CombinedLookupRow = {
  conn_user_id: string | null;
  conn_chain_id: number | null;
  conn_address: string | null;
  conn_connected_at: Date | string | null;
  conn_expires_at: Date | string | null;
  conn_revoked_at: Date | string | null;
  embedded_address: string | null;
};

const at = (value: Date | string) => new Date(value);
const toRecord = (r: Row, knownChecksum?: Address): VenueConnectionRecord => ({
  userId: r.user_id,
  chainId: r.chain_id,
  address: knownChecksum ?? toChecksum(r.address),
  connectedAt: at(r.connected_at),
  expiresAt: at(r.expires_at),
  revokedAt: r.revoked_at === null ? null : at(r.revoked_at),
});

export class PostgresVenueConnectionStore implements VenueConnectionStore {
  constructor(private readonly sql: Sql) {}

  canLookupEmbedded(embedded: Pick<EmbeddedWalletStore, 'find'>): boolean {
    return embedded instanceof PostgresEmbeddedWalletStore && embedded.sharesSql(this.sql);
  }

  async open(input: NewVenueConnection): Promise<VenueConnectionRecord | null> {
    const address = toChecksum(input.address.toLowerCase() as Address);
    return this.sql.begin(async (tx) => {
      const spent = await tx<Array<{ idempotency_key: string }>>`
        INSERT INTO protocol.venue_wallet_nonces (idempotency_key, user_id, address)
        VALUES (${venueConnectKey(input.chainId, input.nonce)}, ${input.userId}, ${address})
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING idempotency_key`;
      if (spent.length === 0) return null;
      const [row] = await tx<Row[]>`
        INSERT INTO protocol.venue_wallet_connections (user_id, chain_id, address, connected_at, expires_at, nonce)
        VALUES (${input.userId}, ${input.chainId}, ${address}, ${input.connectedAt.toISOString()}, ${input.expiresAt.toISOString()}, ${input.nonce})
        ON CONFLICT (user_id, chain_id, lower(address)) DO UPDATE SET
          address = EXCLUDED.address,
          connected_at = EXCLUDED.connected_at,
          expires_at = EXCLUDED.expires_at,
          nonce = EXCLUDED.nonce,
          revoked_at = NULL,
          updated_at = now()
        RETURNING user_id, chain_id, address, connected_at, expires_at, revoked_at`;
      if (!row) throw new Error('protocol.venue_wallet_connections upsert returned no row');
      return toRecord(row, address);
    });
  }

  async list(userId: string, chainId: number): Promise<VenueConnectionRecord[]> {
    const rows = await this.sql<Row[]>`
      SELECT user_id, chain_id, address, connected_at, expires_at, revoked_at FROM protocol.venue_wallet_connections
      WHERE user_id = ${userId} AND chain_id = ${chainId} AND revoked_at IS NULL ORDER BY connected_at DESC`;
    return rows.map((row) => toRecord(row));
  }

  async find(userId: string, chainId: number, address: Address): Promise<VenueConnectionRecord | null> {
    const lower = address.toLowerCase();
    const [row] = await this.sql<Row[]>`
      SELECT user_id, chain_id, address, connected_at, expires_at, revoked_at FROM protocol.venue_wallet_connections
      WHERE user_id = ${userId} AND chain_id = ${chainId} AND lower(address) = ${lower}`;
    return row ? toRecord(row) : null;
  }

  async findConnectionOrEmbedded(input: VenueWalletLookupInput): Promise<VenueWalletLookupResult> {
    const lower = input.address.toLowerCase();
    const [row] = await this.sql<CombinedLookupRow[]>`
      SELECT c.user_id AS conn_user_id,
             c.chain_id AS conn_chain_id,
             c.address AS conn_address,
             c.connected_at AS conn_connected_at,
             c.expires_at AS conn_expires_at,
             c.revoked_at AS conn_revoked_at,
             e.address AS embedded_address
        FROM (SELECT 1) AS _
        LEFT JOIN protocol.venue_wallet_connections c
          ON c.user_id = ${input.userId}
         AND c.chain_id = ${input.chainId}
         AND lower(c.address) = ${lower}
        LEFT JOIN protocol.embedded_wallets e
          ON c.user_id IS NULL
         AND e.user_id = ${input.userId}
         AND lower(e.address) = ${lower}`;
    if (!row) return null;
    if (row.conn_user_id !== null && row.conn_chain_id !== null && row.conn_connected_at !== null && row.conn_expires_at !== null) {
      const checksum = input.checksummed ? input.address : toChecksum(lower);
      return {
        kind: 'connection',
        record: {
          userId: row.conn_user_id,
          chainId: row.conn_chain_id,
          address: checksum,
          connectedAt: at(row.conn_connected_at),
          expiresAt: at(row.conn_expires_at),
          revokedAt: row.conn_revoked_at === null ? null : at(row.conn_revoked_at),
        },
      };
    }
    if (row.embedded_address !== null) {
      const checksum = input.checksummed ? input.address : toChecksum(lower);
      return { kind: 'embedded', address: checksum };
    }
    return null;
  }

  async revoke(userId: string, chainId: number, address: Address, when: Date): Promise<boolean> {
    const rows = await this.sql<Array<{ id: string }>>`
      UPDATE protocol.venue_wallet_connections SET revoked_at = ${when.toISOString()}, updated_at = now()
      WHERE user_id = ${userId} AND chain_id = ${chainId} AND lower(address) = ${address.toLowerCase()} AND revoked_at IS NULL
      RETURNING id`;
    return rows.length > 0;
  }
}
