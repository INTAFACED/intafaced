import type { Sql } from 'postgres';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';

export type PreviousMark =
  | { readonly kind: 'accepted'; readonly price: Amount; readonly at: Date }
  | { readonly kind: 'first_valuation' };

const FIRST_VALUATION: PreviousMark = { kind: 'first_valuation' };

function acceptedMark(price: Amount, at: Date): PreviousMark {
  return price > 0n ? { kind: 'accepted', price, at } : FIRST_VALUATION;
}

export function breakerBasis(previous: PreviousMark): Amount | null {
  return previous.kind === 'accepted' ? previous.price : null;
}

export interface AcceptedMarkStore {
  previous(positionId: string): Promise<PreviousMark>;
  record(positionId: string, mark: { price: Amount; at: Date }): Promise<void>;
}

export function sqlAcceptedMarkStore(sql: Sql): AcceptedMarkStore {
  return {
    async previous(positionId) {
      const rows = await sql<{ accepted_mark: string | null; accepted_mark_at: Date | null }[]>`
        SELECT accepted_mark, accepted_mark_at
        FROM trade.positions
        WHERE id = ${positionId}
        LIMIT 1
      `;
      return readAcceptedMark(rows[0] ?? null);
    },
    async record(positionId, mark) {
      await sql`
        UPDATE trade.positions
        SET accepted_mark = ${formatAmount(mark.price)}, accepted_mark_at = ${mark.at}, updated_at = now()
        WHERE id = ${positionId} AND status = 'open'
      `;
    },
  };
}

export function readAcceptedMark(row: { accepted_mark?: string | null; accepted_mark_at?: Date | string | null } | null): PreviousMark {
  const raw = row?.accepted_mark;
  if (raw == null || raw === '') return FIRST_VALUATION;
  let price: Amount;
  try {
    price = parseAmount(raw);
  } catch {
    return FIRST_VALUATION;
  }
  const stamp = row?.accepted_mark_at;
  const at = stamp instanceof Date ? stamp : stamp != null ? new Date(stamp) : new Date(0);
  return acceptedMark(price, at);
}

export function memoryAcceptedMarkStore(seed: Readonly<Record<string, Amount>> = {}): AcceptedMarkStore {
  const byPosition = new Map<string, { price: Amount; at: Date }>();
  for (const [positionId, price] of Object.entries(seed)) {
    byPosition.set(positionId, { price, at: new Date(0) });
  }
  return {
    async previous(positionId) {
      const found = byPosition.get(positionId);
      return found ? acceptedMark(found.price, found.at) : FIRST_VALUATION;
    },
    async record(positionId, mark) {
      byPosition.set(positionId, { price: mark.price, at: mark.at });
    },
  };
}
