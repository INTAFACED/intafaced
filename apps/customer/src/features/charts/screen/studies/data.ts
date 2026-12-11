import { useMemo } from 'react';
import { z } from 'zod';
import { tradeSchema } from '@intafaced/exchange-contract/schemas';
import { useDataEnv, useSource } from '../../../../data/hooks';
import type { DataEnv } from '../../../../data/queries';
import { combine, type Source } from '../../../../data/source';
import type { Loadable } from '../../../../data/types';
import type { Print } from './math';
import { fundingSchema } from '@intafaced/contracts/customer-screens-charts-studies-data';

const TAPE_LIMIT = 500;
const TAPE_POLL_MS = 10_000;

interface TapeResult {
  ok: true;
  data: Array<z.infer<typeof tradeSchema>>;
}

function tapeSource(env: DataEnv, symbol: string, limit = TAPE_LIMIT): Source<Print[]> {
  const raw = env.poller.source<Array<z.infer<typeof tradeSchema>>>(
    `studies-tape:${symbol}:${limit}`,
    (signal) =>
      env.api.rest(`/trades/${encodeURIComponent(symbol)}`, z.array(tradeSchema), {
        query: { limit },
        signal,
      }) as Promise<TapeResult | { ok: false; reason: string; code?: string; status?: number }>,
    { intervalMs: TAPE_POLL_MS },
  );
  return combine([raw], ([snap]): Loadable<Print[]> => {
    if (snap.status !== 'ready') return snap as Loadable<never>;
    const prints: Print[] = snap.data
      .filter((row) => row.symbol === symbol)
      .map((row) => ({ t: row.timestamp, side: row.side, amount: row.amount, price: row.price }));
    return prints.length === 0 ? { status: 'empty' } : { status: 'ready', data: prints, asOf: snap.asOf };
  });
}

export function useTape(symbol: string, limit = TAPE_LIMIT): Loadable<Print[]> {
  const env = useDataEnv();
  return useSource(useMemo(() => tapeSource(env, symbol, limit), [env, symbol, limit]));
}

const FUNDING_POLL_MS = 60_000;
const FUNDING_LOOKBACK_MS = 24 * 3_600_000;

interface FundingRow {
  t: number;
  rate: string;
}

export interface FundingFeed {
  perpetual: string;
  intervalSeconds: number | null;
  test: boolean;
  rows: FundingRow[];
}

function fundingSource(env: DataEnv, base: string, since: string): Source<FundingFeed> {
  const raw = env.poller.source<z.infer<typeof fundingSchema>>(
    `studies-funding:${base}:${since}`,
    (signal) => env.api.rest('/venue/funding-history', fundingSchema, { query: { base, since }, signal }),
    { intervalMs: FUNDING_POLL_MS },
  );
  return combine([raw], ([snap]): Loadable<FundingFeed> => {
    if (snap.status !== 'ready') return snap as Loadable<never>;
    const rows = snap.data.value.map((row) => ({ t: Date.parse(row.fundingAt), rate: row.rate })).filter((row) => Number.isFinite(row.t));
    rows.sort((a, b) => a.t - b.t);
    return {
      status: 'ready',
      asOf: snap.asOf,
      data: { perpetual: snap.data.symbol, intervalSeconds: snap.data.intervalSeconds, test: snap.data.test, rows },
    };
  });
}

export function useFunding(base: string): Loadable<FundingFeed> {
  const env = useDataEnv();
  const since = useMemo(() => new Date(Math.floor((Date.now() - FUNDING_LOOKBACK_MS) / 3_600_000) * 3_600_000).toISOString(), []);
  return useSource(useMemo(() => fundingSource(env, base, since), [env, base, since]));
}
