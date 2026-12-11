import { useMemo } from 'react';
import { useDataEnv, useSource, type Loadable } from '../../../data';
import { dec } from '../../../data/decimal';
import type { DataEnv } from '../../../data/queries';
import { constantSource } from '../../../data/source';
import type { Fetcher } from '../../../data/poll';
import { BANK_PORTFOLIO_ALLOCATION } from '@intafaced/contracts/bank-portfolio-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

export type ServerAllocation = ProcedureOutput<typeof BANK_PORTFOLIO_ALLOCATION>;

export type AllocationGrouping = 'class' | 'type';

export interface GroupSlice {
  key: string;
  labelKey: 'Cash' | 'Dollar coins' | 'Other crypto' | 'Commodities' | 'Earn' | 'Unclassified' | 'Spendable' | 'Locked';
  share: string;
  assets: string[];
}

const CLASS_LABEL = {
  fiat: 'Cash',
  stablecoin: 'Dollar coins',
  crypto: 'Other crypto',
  commodity: 'Commodities',
  earn: 'Earn',
  unclassified: 'Unclassified',
} as const;
const TYPE_LABEL = { available: 'Spendable', locked: 'Locked' } as const;

export function groupSlices(answer: ServerAllocation, by: AllocationGrouping): GroupSlice[] | null {
  const rows =
    by === 'class'
      ? answer.classes.map((row) => ({
          key: row.class,
          labelKey: CLASS_LABEL[row.class],
          share: row.share,
          assets: row.assets.map((member) => member.asset),
        }))
      : answer.types.map((row) => ({ key: row.type, labelKey: TYPE_LABEL[row.type], share: row.share, assets: [] as string[] }));
  if (rows.some((row) => dec(row.share) === null)) return null;
  return rows
    .filter((row) => dec(row.share)! > 0n)
    .sort((a, b) => (dec(a.share)! === dec(b.share)! ? a.key.localeCompare(b.key) : dec(a.share)! > dec(b.share)! ? -1 : 1));
}

function allocationFetcher(env: DataEnv): Fetcher<ServerAllocation> {
  return (signal) => env.api.call(BANK_PORTFOLIO_ALLOCATION, undefined, { signal });
}

const ALLOCATION_INTERVAL = 30_000;

export function useAllocation(enabled: boolean): Loadable<ServerAllocation> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        env.userId && enabled
          ? env.poller.source<ServerAllocation>(`bank-allocation:${env.userId}`, allocationFetcher(env), {
              intervalMs: ALLOCATION_INTERVAL,
            })
          : constantSource<ServerAllocation>({ status: 'refused', code: 'auth.required' }),
      [env, enabled],
    ),
  );
}
