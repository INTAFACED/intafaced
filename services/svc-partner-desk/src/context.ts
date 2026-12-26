import type { Sql, TransactionSql } from 'postgres';
import type { PartnerDeskEnv, StopPoint } from './env.js';
import type { VenueClient } from './venue/client.js';
import { sure, fieldOf } from '@intafaced/feature-kit';

export type Tx = Sql | TransactionSql;

/** Growing waits for work that fails or finds nothing new, each piece on its own, so no piece holds up another. */
export class Waits {
  private readonly at = new Map<string, { due: number; wait: number }>();
  constructor(
    private readonly firstMs: number,
    private readonly mostMs: number,
  ) {}
  due(key: string): boolean {
    return (this.at.get(key)?.due ?? 0) <= performance.now();
  }
  longer(key: string): void {
    const wait = Math.min(this.mostMs, (this.at.get(key)?.wait ?? this.firstMs / 2) * 2);
    this.at.set(key, { due: performance.now() + wait, wait });
  }
  clear(key: string): void {
    this.at.delete(key);
  }
}

export interface Context {
  readonly sql: Sql;
  readonly venue: VenueClient;
  readonly env: PartnerDeskEnv;
  /** When each account's orders are looked at again. */
  readonly accountWaits: Waits;
  readonly warn: (message: string, error?: unknown) => void;
  /** Does nothing, except in a kill test: there the process stops here for good. */
  readonly stopPoint: (at: StopPoint) => Promise<void>;
}

export const instant = (ms: number | bigint | Date): string => new Date(ms instanceof Date ? ms : Number(ms)).toISOString();

export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  return fieldOf(error, 'code') === '23505' && (constraint === undefined || fieldOf(error, 'constraint_name') === constraint);
}

/** The next nonce for an account: later than every one before it, and close to the venue's clock. */
export async function nextNonce(tx: Tx, account: string, venueNow: number): Promise<bigint> {
  const [row] = await tx<{ last_nonce: string }[]>`
    INSERT INTO partner_desk.accounts AS a (account, last_nonce) VALUES (${account}, ${venueNow})
    ON CONFLICT (account) DO UPDATE SET last_nonce = greatest(a.last_nonce + 1, excluded.last_nonce)
    RETURNING last_nonce`;
  return BigInt(sure(row).last_nonce);
}
