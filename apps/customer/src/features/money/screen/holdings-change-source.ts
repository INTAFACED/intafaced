import { useMemo } from 'react';
import { type BankHoldingsChange } from '@intafaced/contracts/bank-value-history';
import { useDataEnv, useSource, type Loadable } from '../../../data';
import { constantSource } from '../../../data/source';
import { VALUE_DOWN } from './pnl-source';
import { BANK_PORTFOLIO_HOLDINGS_CHANGE } from '@intafaced/contracts/bank-portfolio-procedures';

export type { BankHoldingsChange };

export const CHANGE_RANGES = [
  { key: '24h', hours: 24, label: 'Change 24h' },
  { key: '7d', hours: 24 * 7, label: 'Change 7d' },
  { key: '30d', hours: 24 * 30, label: 'Change 30d' },
] as const;
export type ChangeRangeKey = (typeof CHANGE_RANGES)[number]['key'];

const CHANGE_INTERVAL = 60_000;

export function useHoldingsChange(hours: number): Loadable<BankHoldingsChange> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => {
      if (!env.userId) return constantSource<BankHoldingsChange>({ status: 'refused', code: 'auth.required' });
      return env.poller.source<BankHoldingsChange>(
        `bank-holdings-change:${env.userId}:${hours}h`,
        async (signal) => {
          const from = new Date(Date.now() - hours * 3_600_000).toISOString();
          const result = await env.api.call(BANK_PORTFOLIO_HOLDINGS_CHANGE, { from }, { signal });
          if (result.ok) return result;
          const down = VALUE_DOWN.find((code) => result.code === code || result.message.includes(code));
          return down ? { ok: false, reason: result.reason, code: down, status: 409 } : result;
        },
        { intervalMs: CHANGE_INTERVAL },
      );
    }, [env, hours]),
  );
}
