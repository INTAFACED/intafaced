/** `trade.coins.facts`: a coin's market cap, supply and description, as svc-trade reads them from a public coin-data source. */
import { useMemo } from 'react';
import { TRADE_COIN_FACTS, type CoinFacts } from '@intafaced/contracts/trade-coin-facts-procedures';
import { useDataEnv, useSource, type Loadable } from '../../../data';

/** svc-trade keeps a coin's facts ten minutes, so reading them more often than that shows nothing new. */
const COIN_FACTS_INTERVAL = 10 * 60_000;

export function useCoinFacts(asset: string): Loadable<CoinFacts> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        env.poller.source<CoinFacts>(`coin-facts:${asset}`, (signal) => env.api.call(TRADE_COIN_FACTS, { asset }, { signal }), {
          intervalMs: COIN_FACTS_INTERVAL,
        }),
      [env, asset],
    ),
  );
}
