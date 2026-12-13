import { compare, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import type { WithdrawalLimit } from './config.js';
import type { LimitOverride } from './identity-override.js';

const WITHDRAWAL_STATES_NOT_COUNTED = ['failed', 'canceled'] as const;

export interface Allowance {
  readonly perTx: Amount;
  readonly rolling24h: Amount;
  readonly used24h: Amount;
  readonly left24h: Amount;
  readonly maxNow: Amount;
}

export async function usedInWindow(
  q: Sql,
  query: { userId: string; assetId: string; exceptClientRef?: string; windowSeconds?: number },
): Promise<Amount> {
  const rows = await q<Array<{ used: string }>>`
    SELECT COALESCE(SUM(amount + COALESCE(fee, 0)), 0)::text AS used
      FROM pay.withdrawals
     WHERE user_id = ${query.userId} AND asset_id = ${query.assetId}
       AND status::text NOT IN ${q([...WITHDRAWAL_STATES_NOT_COUNTED])}
       AND updated_at > now() - make_interval(secs => ${query.windowSeconds ?? 86_400})
       AND client_ref <> ${query.exceptClientRef ?? ''}
  `;
  return parseAmount(rows[0]?.used ?? '0');
}

export function allowanceOf(limit: WithdrawalLimit, used: Amount): Allowance {
  const left24h = limit.rolling24h > used ? limit.rolling24h - used : 0n;
  return {
    perTx: limit.perTx,
    rolling24h: limit.rolling24h,
    used24h: used,
    left24h,
    maxNow: compare(limit.perTx, left24h) < 0 ? limit.perTx : left24h,
  };
}

export function inForce(base: WithdrawalLimit, override: LimitOverride | null): WithdrawalLimit {
  if (!override) return base;
  return { perTx: override.perTx ?? base.perTx, rolling24h: override.rolling24h ?? base.rolling24h };
}
