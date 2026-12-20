import { BANK_SPACES_LIST } from '@intafaced/contracts/bank-spaces-list';
import { useMemo } from 'react';
import { useRefreshOnOpen } from '../../../data/refresh-on-open';
import { breakdownSchema } from '@intafaced/contracts/bank-portfolio-reads';
import type { z } from 'zod';
import { classOf, useDataEnv, useSource, type Decimal, type Holding, type Loadable, type PortfolioSummary } from '../../../data';
import { dec, decOrNull, ratio, str, sub, sumOf, type Scaled } from '../../../data/decimal';
import { portfolioSource, type DataEnv } from '../../../data/queries';
import { balancesFetcher } from '../../../data/fetchers';
import type { BalanceEntry } from '../../../data/derive';
import { constantSource, type Source } from '../../../data/source';
import type { Fetcher, Outcome } from '../../../data/poll';
import { BANK_PORTFOLIO_SUMMARY, BANK_PORTFOLIO_BALANCE_BREAKDOWN } from '@intafaced/contracts/bank-portfolio-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

export interface MoneyRow {
  asset: string;
  class: 'cash' | 'crypto';
  amount: Decimal;
  usdValue: Decimal | null;
  usdChange24h: Decimal | null;
  changeRatio: Decimal | null;
  share: Decimal | null;
  priceSymbol: string | null;
  priceUsd: Decimal | null;
}

export interface MoneyView {
  totalUsd: Decimal | null;
  change24hUsd: Decimal | null;
  change24hPct: Decimal | null;
  cashUsd: Decimal | null;
  cryptoUsd: Decimal | null;
  rows: MoneyRow[];
  unpriced: string[];
  unpricedReasons: Record<string, 'no_market' | 'no_price_yet'>;
  windowStart: number | null;
  source: 'server' | 'derived';
  asOf: number;
  btc: { total: Decimal | null; priceUsd: Decimal | null; reason: string | null } | null;
}

export type MoneyScope = string;
export type MoneyUnit = 'USD' | 'BTC';

export type ServerSummary = ProcedureOutput<typeof BANK_PORTFOLIO_SUMMARY>;

function byValue(a: MoneyRow, b: MoneyRow): number {
  const x = dec(a.usdValue);
  const y = dec(b.usdValue);
  if (x === null && y === null) return a.asset.localeCompare(b.asset);
  if (x === null) return 1;
  if (y === null) return -1;
  return x === y ? a.asset.localeCompare(b.asset) : x > y ? -1 : 1;
}

function changeRatioOf(value: Scaled | null, change: Scaled | null): Decimal | null {
  if (value === null || change === null) return null;
  const before = sub(value, change);
  return before > 0n ? decOrNull(ratio(change, before)) : null;
}

function fromServer(summary: ServerSummary): MoneyView {
  const values = summary.priced.map((row) => dec(row.valueUsd));
  const counted = sumOf(values.filter((value): value is Scaled => value !== null));
  const rows: MoneyRow[] = summary.priced.map((row, index) => {
    const value = values[index] ?? null;
    return {
      asset: row.asset,
      class: classOf(row.asset),
      amount: row.amount,
      usdValue: row.valueUsd,
      usdChange24h: row.change24hUsd,
      changeRatio: changeRatioOf(value, dec(row.change24hUsd)),
      share: value !== null && counted > 0n ? decOrNull(ratio(value, counted)) : null,
      priceSymbol: row.pair ? row.pair.replace('/', '-') : null,
      priceUsd: row.priceUsd,
    };
  });
  for (const row of summary.unpriced)
    rows.push({
      asset: row.asset,
      class: classOf(row.asset),
      amount: row.amount,
      usdValue: null,
      usdChange24h: null,
      changeRatio: null,
      share: null,
      priceSymbol: null,
      priceUsd: null,
    });
  rows.sort(byValue);

  const changes = summary.priced.map((row) => dec(row.change24hUsd));
  const priorParts = values.map((value, index) => (value !== null && changes[index] != null ? sub(value, changes[index]!) : null));
  const totalChange = dec(summary.change24hUsd);
  const prior = priorParts.every((part) => part !== null) && priorParts.length > 0 ? sumOf(priorParts as Scaled[]) : null;
  const pct = totalChange !== null && prior !== null && prior > 0n ? decOrNull(ratio(totalChange, prior)) : null;

  return {
    totalUsd: summary.totalUsd,
    change24hUsd: summary.change24hUsd,
    change24hPct: pct,
    cashUsd: summary.cashUsd,
    cryptoUsd: summary.cryptoUsd,
    rows,
    unpriced: summary.unpriced.map((row) => row.asset),
    unpricedReasons: Object.fromEntries(
      summary.unpriced.flatMap((row) => (row.reason === 'no_market' || row.reason === 'no_price_yet' ? [[row.asset, row.reason]] : [])),
    ),
    windowStart: summary.windowStart,
    source: 'server',
    asOf: summary.asOf,
    btc: summary.btc ? { total: summary.btc.total, priceUsd: summary.btc.priceUsd, reason: summary.btc.reason } : null,
  };
}

function fromDerived(summary: PortfolioSummary): MoneyView {
  const rows: MoneyRow[] = summary.holdings.map((holding) => ({
    asset: holding.asset,
    class: holding.class,
    amount: holding.total,
    usdValue: holding.usdValue,
    usdChange24h: holding.usdChange24h,
    changeRatio: changeRatioOf(dec(holding.usdValue), dec(holding.usdChange24h)),
    share: holding.share,
    priceSymbol: holding.priceSymbol,
    priceUsd: holding.priceUsd ?? null,
  }));
  rows.sort(byValue);
  return {
    totalUsd: summary.totalUsd,
    change24hUsd: summary.change24hUsd,
    change24hPct: summary.change24hPct,
    cashUsd: summary.cashUsd,
    cryptoUsd: summary.cryptoUsd,
    rows,
    unpriced: summary.unpriced,
    unpricedReasons: {},
    windowStart: summary.windowStart ?? null,
    source: 'derived',
    asOf: summary.asOf,
    btc: null,
  };
}

const SERVER_SUMMARY_MISSING = 'money.server_summary_missing';
const PRICES_DOWN = 'bank.prices_unavailable';
const SERVER_SUMMARY_KEY = 'bank-portfolio-summary';
export const SUMMARY_INTERVAL = 30_000;

function summaryInput(scope: MoneyScope, unit: MoneyUnit): { scope?: string; displayCurrency?: string } | undefined {
  const input = { ...(scope !== 'combined' ? { scope } : {}), ...(unit === 'BTC' ? { displayCurrency: 'BTC' } : {}) };
  return Object.keys(input).length > 0 ? input : undefined;
}

function summaryFetcher(env: DataEnv, scope: MoneyScope = 'combined', unit: MoneyUnit = 'USD'): Fetcher<ServerSummary> {
  return async (signal): Promise<Outcome<ServerSummary>> => {
    const result = await env.api.call(BANK_PORTFOLIO_SUMMARY, summaryInput(scope, unit), { signal });
    if (result.ok) return result;
    if (result.code === PRICES_DOWN || result.message.includes(PRICES_DOWN))
      return { ok: false, reason: result.reason, code: PRICES_DOWN, status: 409 };
    if (result.reason === 'not_mounted' || result.reason === 'not_supported')
      return { ok: false, reason: result.reason, code: SERVER_SUMMARY_MISSING, status: 404 };
    return result;
  };
}

function serverSource(env: DataEnv, scope: MoneyScope, unit: MoneyUnit): Source<ServerSummary> {
  if (!env.userId) return constantSource({ status: 'refused', code: 'auth.required' });
  const variant = scope === 'combined' && unit === 'USD' ? '' : `:${scope}:${unit}`;
  return env.poller.source(`${SERVER_SUMMARY_KEY}:${env.userId}${variant}`, summaryFetcher(env, scope, unit), {
    intervalMs: SUMMARY_INTERVAL,
  });
}

export function moneyUnitOf(displayCurrency: string): MoneyUnit {
  return displayCurrency === 'BTC' ? 'BTC' : 'USD';
}

const RATE_PROBE_INTERVAL = 3_600_000;

export type DisplayRate = { state: 'usd_or_btc' } | { state: 'pending' } | { state: 'no_rate'; code: string } | { state: 'unchecked' };

const FX_RATE_UNSET = 'bank.fx_rate_unset';

export function useDisplayRate(code: string): DisplayRate {
  const env = useDataEnv();
  const ask = code !== 'USD' && code !== 'BTC';
  const snap = useSource(
    useMemo(
      () =>
        ask && env.userId
          ? env.poller.source(
              `${SERVER_SUMMARY_KEY}:${env.userId}:unit:${code}`,
              async (signal): Promise<Outcome<ServerSummary>> =>
                env.api.call(BANK_PORTFOLIO_SUMMARY, { displayCurrency: code }, { signal }),
              { intervalMs: RATE_PROBE_INTERVAL },
            )
          : constantSource<ServerSummary>({ status: 'refused', code: 'auth.required' }),
      [env, ask, code],
    ),
  );
  if (!ask) return { state: 'usd_or_btc' };
  if (snap.status === 'loading') return { state: 'pending' };
  if (snap.status === 'refused' && snap.code === FX_RATE_UNSET) return { state: 'no_rate', code: snap.code };
  return { state: 'unchecked' };
}

function mapLoadable<A>(snap: Loadable<A>, map: (value: A) => MoneyView): Loadable<MoneyView> {
  if (snap.status !== 'ready') return snap as Loadable<never>;
  const view = map(snap.data);
  return view.rows.length === 0 ? { status: 'empty' } : { status: 'ready', data: view, asOf: snap.asOf };
}

const WAITING: Loadable<PortfolioSummary> = { status: 'loading' };

export function useMoneyPortfolio(scope: MoneyScope = 'combined', unit: MoneyUnit = 'USD'): Loadable<MoneyView> {
  const env = useDataEnv();
  const server = useSource(useMemo(() => serverSource(env, scope, unit), [env, scope, unit]));
  const fallback =
    scope === 'combined' && (server.status === 'error' || (server.status === 'refused' && server.code === SERVER_SUMMARY_MISSING));
  const derived = useSource(useMemo(() => (fallback ? portfolioSource(env) : constantSource(WAITING)), [env, fallback]));
  return useMemo(() => pickMoneyView(fallback, server, derived), [fallback, derived, server]);
}

function pickMoneyView(fallback: boolean, server: Loadable<ServerSummary>, derived: Loadable<PortfolioSummary>): Loadable<MoneyView> {
  if (!fallback) return mapLoadable(server, fromServer);
  const view = mapLoadable(derived, fromDerived);
  return view.status === 'empty' && server.status === 'error' ? server : view;
}

export type HomeHolding = Omit<Holding, 'available' | 'inOrders'> & { changeRatio?: MoneyRow['changeRatio'] };
export type HomePortfolio = Omit<PortfolioSummary, 'holdings'> & {
  holdings: HomeHolding[];
  btc?: MoneyView['btc'];
};

function toHomePortfolio(view: MoneyView): HomePortfolio {
  return {
    totalUsd: view.totalUsd,
    change24hUsd: view.change24hUsd,
    change24hPct: view.change24hPct,
    cashUsd: view.cashUsd,
    cryptoUsd: view.cryptoUsd,
    holdings: view.rows.map((row) => ({
      asset: row.asset,
      class: row.class,
      total: row.amount,
      usdValue: row.usdValue,
      usdChange24h: row.usdChange24h,
      share: row.share,
      priceSymbol: row.priceSymbol,
      priceUsd: row.priceUsd,
      changeRatio: row.changeRatio,
    })),
    unpriced: view.unpriced,
    source: view.source,
    asOf: view.asOf,
    windowStart: view.windowStart,
    btc: view.btc,
  };
}

export function useHomePortfolio(unit: MoneyUnit = 'USD'): Loadable<HomePortfolio> {
  const money = useMoneyPortfolio('combined', unit);
  return useMemo(
    () =>
      money.status === 'ready' ? { status: 'ready', data: toHomePortfolio(money.data), asOf: money.asOf } : (money as Loadable<never>),
    [money],
  );
}

export interface NamedAccount {
  id: string;
  name: string;
  asset: string;
  balance: Decimal;
}

const SPACES_PAGE = 200;

function accountsFetcher(env: DataEnv): Fetcher<NamedAccount[]> {
  return async (signal) => {
    const result = await env.api.call(BANK_SPACES_LIST, { limit: SPACES_PAGE }, { signal });
    if (!result.ok) return result;
    if (result.data.length >= SPACES_PAGE) return { ok: false, reason: 'spaces_list_may_be_partial' };
    return {
      ok: true,
      data: result.data
        .filter((space) => space.kind === 'named')
        .map((space) => ({ id: space.id, name: space.name, asset: space.assetId, balance: space.balance })),
    };
  };
}

export function useNamedAccounts(): Loadable<NamedAccount[]> {
  const env = useDataEnv();
  const source = useMemo(
    () =>
      env.userId
        ? env.poller.source(`bank-named-accounts:${env.userId}`, accountsFetcher(env), { intervalMs: 60_000 })
        : constantSource<NamedAccount[]>({ status: 'empty' }),
    [env],
  );
  const snap = useSource(source);
  return useMemo(() => (snap.status === 'ready' && snap.data.length === 0 ? { status: 'empty' } : snap), [snap]);
}

const BALANCE_INTERVAL = 15_000;

export interface LockSplit {
  total?: Decimal;
  available: Decimal;
  inOrders: Decimal;
  locked: Decimal;
  claims: ReadonlyArray<{ kind: string; purpose: string; amount: Decimal }>;
}

function lockSplits(answer: z.input<typeof breakdownSchema>): Record<string, LockSplit> | null {
  const out: Record<string, LockSplit> = {};
  for (const asset of answer.assets) {
    const amounts = [
      asset.total,
      asset.available,
      ...asset.locked.flatMap((lock) => [lock.amount, ...lock.claims.map((claim) => claim.amount)]),
    ];
    if (amounts.some((amount) => dec(amount) === null)) return null;
    const hold = asset.locked.filter((lock) => lock.kind === 'hold');
    const other = asset.locked.filter((lock) => lock.kind !== 'hold');
    const sum = (locks: typeof asset.locked) => sumOf(locks.map((lock) => dec(lock.amount)!));
    out[asset.assetId] = {
      total: asset.total,
      available: asset.available,
      inOrders: str(sum(hold)),
      locked: str(sum(other)),
      claims: asset.locked.flatMap((lock) => {
        const named = lock.claims.map((claim) => ({ kind: lock.kind, purpose: claim.purpose, amount: claim.amount }));
        const rest = sub(dec(lock.amount)!, sumOf(lock.claims.map((claim) => dec(claim.amount)!)));
        return rest > 0n ? [...named, { kind: lock.kind, purpose: '', amount: str(rest) }] : named;
      }),
    };
  }
  return out;
}

function breakdownFetcher(env: DataEnv): Fetcher<Record<string, LockSplit>> {
  return async (signal) => {
    const result = await env.api.call(BANK_PORTFOLIO_BALANCE_BREAKDOWN, { scope: 'main' }, { signal });
    if (!result.ok) return result;
    const splits = lockSplits(result.data);
    return splits ? { ok: true, data: splits } : { ok: false, reason: 'invalid_response', code: 'money.breakdown_invalid' };
  };
}

export function useLockSplits(enabled: boolean): Loadable<Record<string, LockSplit>> {
  const env = useDataEnv();
  useRefreshOnOpen(env, enabled && env.userId ? `bank-balance-breakdown:${env.userId}` : null);
  return useSource(
    useMemo(
      () =>
        env.userId && enabled
          ? env.poller.source<Record<string, LockSplit>>(`bank-balance-breakdown:${env.userId}`, breakdownFetcher(env), {
              intervalMs: BALANCE_INTERVAL,
            })
          : constantSource<Record<string, LockSplit>>({ status: 'refused', code: 'auth.required' }),
      [env, enabled],
    ),
  );
}

export function useAssetBalances(enabled: boolean): Loadable<Record<string, BalanceEntry>> {
  const env = useDataEnv();
  useRefreshOnOpen(env, enabled && env.userId ? `balance:${env.userId}` : null);
  return useSource(
    useMemo(
      () =>
        env.userId && enabled
          ? env.poller.source<Record<string, BalanceEntry>>(`balance:${env.userId}`, balancesFetcher(env.api), {
              intervalMs: BALANCE_INTERVAL,
            })
          : constantSource<Record<string, BalanceEntry>>({ status: 'refused', code: 'auth.required' }),
      [env, enabled],
    ),
  );
}
