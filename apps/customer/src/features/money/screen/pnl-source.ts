import { useCallback, useMemo } from 'react';
import { useDataEnv, useSource, useVenueTickersIf, type Loadable } from '../../../data';
import { constantSource } from '../../../data/source';
import {
  TAX_BASIS_OVERRIDE_REMOVE,
  TAX_BASIS_OVERRIDE_SET,
  TAX_LOT_BOOK,
  TAX_MISSING_BASIS,
  TAX_PICK_SALE_LOT,
  TAX_PNL_OVER_TIME,
  TAX_SET_DAY_METHOD,
  TAX_SET_INCLUDE_TRANSFERS,
  TAX_SET_LOT_METHOD,
} from '@intafaced/contracts/tax-procedures';
import { LOT_METHODS, venueSellPrice, type LotBook, type LotMethod, type MissingBasis, type VenuePrices } from './pnl-model';
import type { Decimal } from '../../../data';
import { useResource } from '../../../shared/resource';
import { useVenueApi } from '../../trade';
import type { PnlOverTime } from './pnl-time-model';
import { BANK_VALUE_HISTORY_UNAVAILABLE, VALUE_PRICES_DOWN, type BankValueOverTime } from './value-time-model';
import { BANK_PORTFOLIO_VALUE_OVER_TIME } from '@intafaced/contracts/bank-portfolio-procedures';

const LOT_BOOK_INTERVAL = 60_000;

export type LotBookAsk = LotMethod | 'saved' | null;

const bookKey = (userId: string, ask: LotMethod | 'saved') => `tax-lot-book:${userId}:${ask}`;
const missingKey = (userId: string, ask: LotMethod | 'saved') => `tax-missing-basis:${userId}:${ask}`;
const pnlKeys = new Set<string>();
const PNL_KEYS_KEPT = 8;
const refreshPnl = (env: ReturnType<typeof useDataEnv>) => {
  for (const key of pnlKeys) env.poller.refresh(key);
};
const askInput = (ask: LotMethod | 'saved') => (ask === 'saved' ? {} : { method: ask });

export function useLotBook(method: LotBookAsk): Loadable<LotBook> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        method === null
          ? constantSource<LotBook>({ status: 'refused', code: 'tax.lot_method_required' })
          : env.userId
            ? env.poller.source<LotBook>(
                bookKey(env.userId, method),
                (signal) => env.api.call(TAX_LOT_BOOK, askInput(method), { signal }),
                { intervalMs: LOT_BOOK_INTERVAL },
              )
            : constantSource<LotBook>({ status: 'refused', code: 'auth.required' }),
      [env, method],
    ),
  );
}

export function useMissingBasis(method: LotBookAsk): Loadable<MissingBasis> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        method === null
          ? constantSource<MissingBasis>({ status: 'refused', code: 'tax.lot_method_required' })
          : env.userId
            ? env.poller.source<MissingBasis>(
                missingKey(env.userId, method),
                (signal) => env.api.call(TAX_MISSING_BASIS, askInput(method), { signal }),
                { intervalMs: LOT_BOOK_INTERVAL },
              )
            : constantSource<MissingBasis>({ status: 'refused', code: 'auth.required' }),
      [env, method],
    ),
  );
}

export function usePnlOverTime(ask: { from: string; to?: string; utcOffsetMinutes: number } | null): Loadable<PnlOverTime> {
  const env = useDataEnv();
  const from = ask?.from;
  const to = ask?.to;
  const offset = ask?.utcOffsetMinutes;
  return useSource(
    useMemo(() => {
      if (from === undefined || offset === undefined) return constantSource<PnlOverTime>({ status: 'empty' });
      if (!env.userId) return constantSource<PnlOverTime>({ status: 'refused', code: 'auth.required' });
      const key = `tax-pnl-over-time:${env.userId}:${from}:${to ?? 'now'}:${offset}`;
      pnlKeys.delete(key);
      pnlKeys.add(key);
      if (pnlKeys.size > PNL_KEYS_KEPT) pnlKeys.delete(pnlKeys.values().next().value!);
      const input = { from, ...(to === undefined ? {} : { to }), utcOffsetMinutes: offset };
      return env.poller.source<PnlOverTime>(key, (signal) => env.api.call(TAX_PNL_OVER_TIME, input, { signal }), {
        intervalMs: LOT_BOOK_INTERVAL,
      });
    }, [env, from, to, offset]),
  );
}

export const VALUE_DOWN = [VALUE_PRICES_DOWN, BANK_VALUE_HISTORY_UNAVAILABLE];
const PAST_RANGE_INTERVAL = 15 * 60_000;

export function useValueOverTime(ask: { from: string; to?: string } | null): Loadable<BankValueOverTime> {
  const env = useDataEnv();
  const from = ask?.from;
  const to = ask?.to;
  return useSource(
    useMemo(() => {
      if (from === undefined) return constantSource<BankValueOverTime>({ status: 'empty' });
      if (!env.userId) return constantSource<BankValueOverTime>({ status: 'refused', code: 'auth.required' });
      const input = { from, ...(to === undefined ? {} : { to }) };
      return env.poller.source<BankValueOverTime>(
        `bank-value-over-time:${env.userId}:${from}:${to ?? 'now'}`,
        async (signal) => {
          const result = await env.api.call(BANK_PORTFOLIO_VALUE_OVER_TIME, input, { signal });
          if (result.ok) return result;
          const down = VALUE_DOWN.find((code) => result.code === code || result.message.includes(code));
          return down ? { ok: false, reason: result.reason, code: down, status: 409 } : result;
        },
        { intervalMs: to !== undefined && Date.parse(to) <= Date.now() ? PAST_RANGE_INTERVAL : LOT_BOOK_INTERVAL },
      );
    }, [env, from, to]),
  );
}

export type BasisOutcome = { ok: true } | { ok: false; code: string; unsure: boolean };

export function useBasisOverride(): {
  set: (input: { lotId: string; pricePerUnit: string; date: string; sourceNote: string }) => Promise<BasisOutcome>;
  remove: (lotId: string) => Promise<BasisOutcome>;
} {
  const env = useDataEnv();
  return useMemo(() => {
    const reread = () => {
      if (!env.userId) return;
      for (const each of [...LOT_METHODS, 'saved' as const]) {
        env.poller.refresh(bookKey(env.userId, each));
        env.poller.refresh(missingKey(env.userId, each));
      }
      refreshPnl(env);
    };
    const done = (result: { ok: true } | { ok: false; code?: string; reason: string }): BasisOutcome => {
      if (!result.ok) {
        const unsure = result.reason === 'uncertain';
        if (unsure) reread();
        return { ok: false, code: result.code ?? result.reason, unsure };
      }
      reread();
      return { ok: true };
    };
    return {
      set: async (input) => done(await env.api.call(TAX_BASIS_OVERRIDE_SET, input)),
      remove: async (lotId) => done(await env.api.call(TAX_BASIS_OVERRIDE_REMOVE, { lotId })),
    };
  }, [env]);
}

export type LotChoice =
  | { choice: 'lotMethod'; input: { assetId: string | null; method: LotMethod | null } }
  | { choice: 'dayMethod'; input: { day: string; assetId: string | null; method: LotMethod | null } }
  | { choice: 'saleLot'; input: { saleTxId: string; assetId: string; lotId: string | null } }
  | { choice: 'includeTransfers'; input: { include: boolean | null } };

function saveChoice(api: ReturnType<typeof useDataEnv>['api'], choice: LotChoice) {
  switch (choice.choice) {
    case 'lotMethod':
      return api.call(TAX_SET_LOT_METHOD, choice.input);
    case 'dayMethod':
      return api.call(TAX_SET_DAY_METHOD, choice.input);
    case 'saleLot':
      return api.call(TAX_PICK_SALE_LOT, choice.input);
    case 'includeTransfers':
      return api.call(TAX_SET_INCLUDE_TRANSFERS, choice.input);
  }
}

export function useSaveLotChoice(): (choice: LotChoice) => Promise<BasisOutcome> {
  const env = useDataEnv();
  return useCallback(
    async (choice) => {
      const result = await saveChoice(env.api, choice);
      const unsure = !result.ok && result.reason === 'uncertain';
      if ((result.ok || unsure) && env.userId) {
        for (const each of choice.choice === 'includeTransfers' ? [...LOT_METHODS, 'saved' as const] : ['saved' as const]) {
          env.poller.refresh(bookKey(env.userId, each));
          env.poller.refresh(missingKey(env.userId, each));
        }
        refreshPnl(env);
      }
      return result.ok ? { ok: true } : { ok: false, code: result.code ?? result.reason, unsure };
    },
    [env],
  );
}

const DOLLAR_QUOTES = new Set(['USDC', 'USDT']);

export interface VenueCoinPrices {
  readonly prices: VenuePrices;
  readonly dayMoves: VenuePrices;
}

export function useVenuePrices(assets: readonly string[]): VenueCoinPrices {
  const venue = useVenueApi();
  const key = [...new Set(assets)].sort().join(',');
  const tickers = useVenueTickersIf(key !== '');
  const { resource } = useResource<{ prices: VenuePrices; markets: ReadonlyMap<string, string> }>(async (signal) => {
    if (!key) return { ok: true, data: NOTHING_PRICED };
    const markets = await venue.markets(signal);
    if (!markets.ok) return markets;
    const prices = new Map<string, Decimal>();
    const pairs = new Map<string, string>();
    const matched: Array<{ asset: string; symbol: string }> = [];
    for (const asset of key.split(',')) {
      const market = markets.data.value.find((m) => m.kind === 'spot' && m.baseAsset === asset && DOLLAR_QUOTES.has(m.quoteAsset));
      if (!market) continue;
      pairs.set(asset, market.symbol);
      matched.push({ asset, symbol: market.symbol });
    }
    await Promise.all(
      matched.map(async ({ asset, symbol }) => {
        const best = await venue.bestPrices(symbol, signal);
        const price = best.ok ? venueSellPrice(best.data.value.bid) : null;
        if (price !== null) prices.set(asset, price);
      }),
    );
    return { ok: true, data: { prices, markets: pairs } };
  }, `pnl-venue-prices:${key}`);
  const read = resource.status === 'ready' ? resource.data : NOTHING_PRICED;
  return useMemo(() => {
    const dayMoves = new Map<string, Decimal>();
    if (tickers.status === 'ready')
      for (const [asset, symbol] of read.markets) {
        const move = tickers.data.value[symbol]?.change ?? null;
        if (move !== null) dayMoves.set(asset, move);
      }
    return { prices: read.prices, dayMoves };
  }, [read, tickers]);
}
const NOTHING_PRICED: { prices: VenuePrices; markets: ReadonlyMap<string, string> } = { prices: new Map(), markets: new Map() };
