import { BANK_SPACES_LIST } from '@intafaced/contracts/bank-spaces-list';
import { useCallback, useMemo, useState } from 'react';
import { OPS_VALUATION_PRICES } from '@intafaced/contracts/ops-public-procedures';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import type { ApiResult } from '../../../shared/api';
import { useApi, useSession } from '../../session';
import { createProtocolApi } from '../../protocol';
import { APP_CHAIN_ID, nativeCurrency, networkLabel } from '../../protocol';
import { useOwnerReader, type VenueDepositRoute } from '../../protocol';
import { usePolled } from '../../protocol';
import { createVenueAccountApi } from '../../protocol';
import type { VenueListedWithdrawal, VenueWithdrawalNetwork } from '@intafaced/contracts/protocol-venue-account';
import { useResource } from '../../../shared/resource';
import { useVenueApi, worthOf } from '../../trade';
import type { VenueStakingAccount, VenueVaultHoldings } from '../../trade';
import { formatAmount, parseAmount } from '../../../shared/money';
import { isTestBuild } from '../../../shared/test-build';
import { partnerReadOf, type PartnerRead } from './partner-read';
import {
  readWallet,
  venueRows,
  walletHoldings,
  walletTokens,
  type NodeRead,
  type VenueRow,
  type WalletHoldings,
  type WalletNetwork,
  type WalletRead,
} from './where-it-sits';
import { PAR_ASSETS, quoteFromCandles, standing, type PartRead, type VenueMarketQuotes, type VenueQuote } from './standing';

export const READ_EVERY_MS = 3_000;
export const VALUATION_REFRESH_MS = READ_EVERY_MS * 10;
const OTHER_NETWORK_EVERY_MS = READ_EVERY_MS * 5;
const AMM_PAIRS_CACHE_MS = 60_000;
const NO_POOLS_HERE = 'protocol.amm_factory_unset';

type AmmPairsData = Extract<Awaited<ReturnType<ReturnType<typeof createProtocolApi>['ammPairs']>>, { ok: true }>['data'];
interface SharedAmmPairs {
  inFlight: Promise<ApiResult<AmmPairsData>> | null;
  result: ApiResult<AmmPairsData> | null;
  at: number;
}
const sharedAmmPairs = new WeakMap<object, SharedAmmPairs>();

interface SharedValuation {
  inFlight: Promise<ApiResult<ValuationPrices>> | null;
  data: ValuationPrices | null;
  at: number;
}
const sharedValuation = new WeakMap<object, SharedValuation>();

function awaitWithSignal<T>(flight: Promise<ApiResult<T>>, signal?: AbortSignal): Promise<ApiResult<T>> {
  if (!signal) return flight;
  if (signal.aborted) return Promise.resolve({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
  return new Promise((resolve) => {
    const onAbort = () => resolve({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
    signal.addEventListener('abort', onAbort, { once: true });
    void flight.then((result) => {
      signal.removeEventListener('abort', onAbort);
      if (!signal.aborted) resolve(result);
    });
  });
}

function readSharedAmmPairs(
  transport: ReturnType<typeof useApi>,
  protocol: ReturnType<typeof createProtocolApi>,
  signal?: AbortSignal,
): Promise<ApiResult<AmmPairsData>> {
  const entry = sharedAmmPairs.get(transport);
  if (entry?.result && Date.now() - entry.at < AMM_PAIRS_CACHE_MS) {
    return Promise.resolve(entry.result);
  }
  if (entry?.inFlight) return awaitWithSignal(entry.inFlight, signal);
  const next: SharedAmmPairs = entry ?? { inFlight: null, result: null, at: 0 };
  const flight = protocol.ammPairs().then((result) => {
    if (next.inFlight === flight) next.inFlight = null;
    if ((result.ok || result.code === NO_POOLS_HERE) && sharedAmmPairs.get(transport) === next) {
      next.result = result;
      next.at = Date.now();
    }
    return result;
  });
  next.inFlight = flight;
  sharedAmmPairs.set(transport, next);
  return awaitWithSignal(flight, signal);
}

function usePoolTokens() {
  const transport = useApi();
  const protocol = useMemo(() => createProtocolApi(transport), [transport]);
  return useResource(
    (signal) => readSharedAmmPairs(transport, protocol, signal),
    'assets:pairs',
    (failure) => (failure.code === NO_POOLS_HERE ? null : OTHER_NETWORK_EVERY_MS),
  ).resource;
}

const UNREAD: WalletRead = { ok: false };

/**
 * One network of the wallet. A coin list that arrives late changes what is asked, and the asking starts over. A wallet
 * that could not be read keeps saying so until the new answer, instead of falling back to its loading rows. Balances
 * are not kept: they were read without the new coins.
 */
export function useWalletRead(
  owner: string,
  chainId: number,
  deposit: VenueDepositRoute | null,
  pools: ReturnType<typeof usePoolTokens>,
  {
    asked = true,
    everyMs = READ_EVERY_MS,
    payouts,
  }: { asked?: boolean; everyMs?: number; payouts?: readonly VenueWithdrawalNetwork[] } = {},
) {
  const reader = useOwnerReader(owner, chainId);
  const tokens = useMemo(
    () => (asked ? walletTokens(nativeCurrency(chainId), pools, { chainId, deposit, payouts }) : null),
    [asked, pools, chainId, deposit, payouts],
  );
  const node: NodeRead | null = reader ? (method, params) => reader.read(method, params) : null;
  const key = `${owner}:${chainId}:${reader?.via ?? 'reader-loading'}:${tokens === null ? 'tokens-loading' : tokens.map((token) => token.address ?? token.symbol).join(',')}`;
  const read = usePolled<WalletRead>(
    async () => (tokens === null || node === null ? null : { ok: true as const, data: await readWallet(node, chainId, owner, tokens) }),
    key,
    everyMs,
    'foreground',
  );
  const of = `${owner}:${chainId}`;
  const [unreadOf, setUnreadOf] = useState<string | null>(null);
  const answered = read.data ? (read.data.ok ? null : of) : unreadOf;
  if (answered !== unreadOf) setUnreadOf(answered);
  const data = read.data ?? (unreadOf === of ? UNREAD : null);
  return { read: useMemo(() => ({ ...read, data }), [read, data]), canAsk: reader?.via !== 'none' };
}

/** The wallet on the venue's network, and on the app's own network, the one Receive gives, when the two differ. */
function useWalletNetworks(
  owner: string,
  chainId: number,
  network: string,
  deposit: VenueDepositRoute | null,
  payouts?: readonly VenueWithdrawalNetwork[],
) {
  const pools = usePoolTokens();
  const both = chainId !== APP_CHAIN_ID;
  const { read: wallet, canAsk: canAskHere } = useWalletRead(owner, chainId, deposit, pools, { payouts });
  const { read: other, canAsk } = useWalletRead(owner, APP_CHAIN_ID, deposit, pools, {
    asked: both,
    everyMs: OTHER_NETWORK_EVERY_MS,
    payouts,
  });
  const unlisted = pools.status === 'failed' && pools.failure.code !== NO_POOLS_HERE;
  const networks = useMemo<WalletNetwork[]>(
    () => [
      { chainId, name: network, data: wallet.data, unlisted: unlisted && !both, asked: canAskHere },
      ...(both ? [{ chainId: APP_CHAIN_ID, name: networkLabel(APP_CHAIN_ID).name, data: other.data, unlisted, asked: canAsk }] : []),
    ],
    [chainId, network, wallet.data, other.data, unlisted, both, canAsk, canAskHere],
  );
  const { reload } = wallet;
  const { reload: reloadOther } = other;
  const reloadWallet = useCallback(() => {
    reload();
    reloadOther();
  }, [reload, reloadOther]);
  return { wallet, networks, reloadWallet };
}

export type VenueVaults = { read: true; asOf: string; holdings: VenueVaultHoldings } | { read: false; notOffered: boolean };

export type VenueStakingRead = { read: true; asOf: string; account: VenueStakingAccount } | { read: false; detail: string };

export interface VenueRead {
  asOf: string;
  rows: VenueRow[];
  /**
   * What the exchange says the account is worth, open results included, in the dollar of its row. The row's own `total` leaves them out at
   * some exchanges and not at others. Null: the exchange names no such figure, and the row is all there is.
   */
  worth: { asset: string; amount: string } | null;
  vaults: VenueVaults;
  staking: VenueStakingRead;
}

export async function readVenue(venue: ReturnType<typeof useVenueApi>, owner: string, signal?: AbortSignal): Promise<ApiResult<VenueRead>> {
  const [balances, orders, vaults, staking, summary] = await Promise.all([
    venue.balances(owner, signal),
    venue.openOrders(owner, signal),
    venue.vaultHoldings(owner, signal),
    venue.stakingAccount(owner, signal),
    venue.accountSummary(owner, signal),
  ]);
  if (!balances.ok) return balances;
  if (!orders.ok) return orders;
  // without it nobody knows whether an open result is missing from the rows, so the account counts as unread
  if (!summary.ok && !(summary.code ?? '').endsWith('not_offered')) return summary;
  const now = summary.ok ? summary.data.value : null;
  const amount = now && worthOf(now);
  const worth = now && amount !== null ? { asset: now.asset, amount } : null;
  return {
    ok: true,
    data: {
      asOf: balances.data.asOf,
      rows: venueRows(balances.data.value, orders.data.value, now, worth),
      worth,
      vaults: vaults.ok
        ? { read: true, asOf: vaults.data.asOf, holdings: vaults.data.value }
        : { read: false, notOffered: (vaults.code ?? '').endsWith('not_offered') },
      staking: staking.ok
        ? { read: true, asOf: staking.data.asOf, account: staking.data.value }
        : { read: false, detail: staking.message ?? '' },
    },
  };
}

function useVenueRead(owner: string) {
  const venue = useVenueApi();
  return usePolled<VenueRead>((signal) => readVenue(venue, owner, signal), `assets:venue:${owner}`, READ_EVERY_MS, 'foreground');
}

export interface WithdrawalsRead {
  asOf: string;
  value: readonly VenueListedWithdrawal[];
}

function useWithdrawalsRead(owner: string) {
  const { api } = useSession();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  return usePolled<WithdrawalsRead>(
    async (signal) => {
      const read = await account.withdrawals(owner, signal);
      return read.ok ? { ok: true as const, data: { asOf: read.data.asOf, value: read.data.value } } : read;
    },
    `assets:withdrawals:${owner}`,
    READ_EVERY_MS,
    'foreground',
  );
}

type WithdrawalSnapshot = { data: WithdrawalsRead | null; failure: unknown };

export function pendingWithdrawals({ data, failure }: WithdrawalSnapshot): VenueListedWithdrawal[] {
  if (failure) return [];
  return (data?.value ?? []).filter((w) => w.status === 'pending');
}

export function movingPart(snapshot: WithdrawalSnapshot): PartRead | null {
  const { data: read, failure } = snapshot;
  if (!read) return failure ? null : { state: 'reading' };
  if (failure) return { state: 'unread' };
  // One without an answer may still be in the trading account's own balance, so counting it here could count it twice.
  const pending = pendingWithdrawals(snapshot).filter((w) => !w.unanswered);
  if (pending.length === 0) return null;
  return { state: 'read', asOf: read.asOf, rows: pending.map((w) => ({ asset: w.asset, amount: w.amount, key: `withdrawal:${w.nonce}` })) };
}

export type { PartnerRead } from './partner-read';

export function usePartnerSpaces() {
  const { api, userId } = useSession();
  return usePolled(
    (signal) => api.call(BANK_SPACES_LIST, { limit: 200 }, { signal }),
    `standing:partner:${userId}`,
    READ_EVERY_MS,
    'foreground',
  );
}

export function usePartnerRead(): PartnerRead {
  const read = usePartnerSpaces();
  return partnerReadOf(read.failure ? null : read.data, read.failure);
}

const VALUATION_DEDUP_MS = 5_000;

function useValuationPrices(): { prices: ValuationPrices | null; failed: boolean } {
  const { api } = useSession();
  const read = usePolled(
    (signal) => {
      const entry = sharedValuation.get(api);
      if (entry?.data && Date.now() - entry.at < VALUATION_DEDUP_MS) {
        return Promise.resolve({ ok: true as const, data: entry.data });
      }
      if (entry?.inFlight) return awaitWithSignal(entry.inFlight, signal);
      const next: SharedValuation = entry ?? { inFlight: null, data: null, at: 0 };
      const flight = api.call(OPS_VALUATION_PRICES, undefined).then((result) => {
        if (next.inFlight === flight) next.inFlight = null;
        if (result.ok && sharedValuation.get(api) === next) {
          next.data = result.data;
          next.at = Date.now();
        }
        return result;
      });
      next.inFlight = flight;
      sharedValuation.set(api, next);
      return awaitWithSignal(flight, signal);
    },
    'standing:prices',
    VALUATION_REFRESH_MS,
    'foreground',
  );
  return { prices: read.failure ? null : read.data, failed: Boolean(read.failure) };
}

function useVenueMarketQuotes(
  enabled: boolean,
  venueName: string,
  venueTest: boolean,
  assets: readonly string[],
): VenueMarketQuotes | 'reading' | null {
  const venue = useVenueApi();
  const key = enabled && assets.length > 0 ? `standing:venue-quotes:${venueName}:${assets.join(',')}` : 'standing:venue-quotes:off';
  const read = usePolled<VenueMarketQuotes>(
    async (signal) => {
      if (!enabled || assets.length === 0) return null;
      const markets = await venue.markets(signal);
      if (!markets.ok) return markets;
      const spot = markets.data.value.filter((m) => m.kind === 'spot');
      const matched: Array<{ asset: string; symbol: string }> = [];
      for (const asset of assets) {
        const market =
          spot.find((m) => m.baseAsset.toUpperCase() === asset && m.quoteAsset.toUpperCase() === 'USDT') ??
          spot.find((m) => m.baseAsset.toUpperCase() === asset && m.quoteAsset.toUpperCase() === 'USDC');
        if (market) matched.push({ asset, symbol: market.symbol });
      }
      const byAsset = new Map<string, VenueQuote>();
      let latestAsOf = markets.data.asOf;
      await Promise.all(
        matched.map(async ({ asset, symbol }) => {
          const candles = await venue.candles(symbol, '1h', 25, signal);
          if (!candles.ok) {
            byAsset.set(asset, { symbol, last: null, open: null, windowStart: null });
            return;
          }
          if (Date.parse(candles.data.asOf) > Date.parse(latestAsOf)) latestAsOf = candles.data.asOf;
          byAsset.set(asset, quoteFromCandles(symbol, candles.data.value, candles.data.asOf));
        }),
      );
      return { ok: true as const, data: { venueName, test: venueTest, asOf: latestAsOf, byAsset } };
    },
    key,
    VALUATION_REFRESH_MS,
    'foreground',
  );
  if (!enabled || !assets.length) return null;
  return read.failure ? null : (read.data ?? 'reading');
}

export function vaultsUnavailable(data: VenueRead | null) {
  return data !== null && !data.vaults.read && !data.vaults.notOffered;
}

export function venuePart(read: { data: VenueRead | null; failure: unknown }): PartRead {
  if (!read.data) return read.failure ? { state: 'unread' } : { state: 'reading' };
  if (vaultsUnavailable(read.data) && !read.data.rows.some((row) => /[1-9]/.test(row.total))) {
    return { state: 'unread' };
  }
  const vaults = read.data.vaults.read ? read.data.vaults.holdings.positions : [];
  const { worth } = read.data;
  return {
    state: 'read',
    asOf: read.data.asOf,
    rows: [
      // in place of the row's own total, never on top of it: some exchanges count the open result there already
      ...read.data.rows.map((row) => ({ asset: row.asset, amount: row.asset === worth?.asset ? worth.amount : row.total })),
      ...vaults.map((p) => ({ asset: p.asset, amount: p.equity, key: `vault:${p.vault}` })),
    ],
  };
}

export function venueTotals(data: VenueRead): { asset: string; venue: string; parts: string } | null {
  if (!data.vaults.read || !data.vaults.holdings.accountValue) return null;
  const { asset, amount } = data.vaults.holdings.accountValue;
  let parts = 0n;
  for (const row of data.rows) if (row.asset === asset) parts += parseAmount(row.total);
  for (const p of data.vaults.holdings.positions) if (p.asset === asset) parts += parseAmount(p.equity);
  return { asset, venue: amount, parts: formatAmount(parts) };
}

function walletPart(held: WalletHoldings): PartRead {
  if (held.state !== 'read') return held;
  return { ...held, rows: held.rows.map((row) => ({ asset: row.symbol, amount: row.amount, key: row.key })) };
}

export function usePartnerStanding(unit: 'USD' | 'BTC') {
  const partner = usePartnerRead();
  const { prices, failed } = useValuationPrices();
  const result = standing(
    partner.state === 'none'
      ? []
      : [
          {
            id: 'partner' as const,
            label: partner.state === 'read' ? partner.label : '',
            test: isTestBuild(),
            read: partner.state === 'read' ? { state: 'read' as const, asOf: partner.asOf, rows: partner.rows } : partner,
          },
        ],
    failed ? null : (prices ?? 'reading'),
    unit,
  );
  return { partner, standing: result, pricesFailed: failed, valued: result.parts.find((part) => part.id === 'partner') };
}

export function useStanding(
  owner: string,
  chainId: number,
  names: {
    network: string;
    venue: string;
    venueTest: boolean;
    deposit: VenueDepositRoute | null;
    withdrawalNetworks?: readonly VenueWithdrawalNetwork[] | undefined;
  },
  unit: 'USD' | 'BTC',
) {
  const { wallet, networks, reloadWallet } = useWalletNetworks(owner, chainId, names.network, names.deposit, names.withdrawalNetworks);
  const snapshot = useVenueRead(owner);
  const venue = snapshot.failure ? { ...snapshot, data: null } : snapshot;
  const withdrawals = useWithdrawalsRead(owner);
  const partner = usePartnerRead();
  const { prices, failed } = useValuationPrices();
  const walletRead = walletPart(walletHoldings(networks));
  const answered = networks.filter(({ data }) => data?.ok);
  const venueRead = venuePart(venue);
  const movingRead = movingPart(withdrawals);
  const partnerRead: PartRead | null =
    partner.state === 'none' ? null : partner.state === 'read' ? { state: 'read', asOf: partner.asOf, rows: partner.rows } : partner;
  const published = !failed && prices?.published ? prices : null;
  const venueAssets = (() => {
    if (!published) return [];
    const listed = new Set(published.prices.map((row) => row.asset.toUpperCase()));
    const need = new Set<string>();
    for (const part of [walletRead, venueRead, partnerRead, movingRead]) {
      if (part?.state !== 'read') continue;
      for (const row of part.rows) {
        if (!/[1-9]/.test(row.amount)) continue;
        const code = row.asset.toUpperCase();
        if (!PAR_ASSETS.has(code) && !listed.has(code)) need.add(code);
      }
    }
    if (unit === 'BTC' && !listed.has('BTC')) need.add('BTC');
    return [...need].sort();
  })();
  const venueQuotes = useVenueMarketQuotes(Boolean(published), names.venue, names.venueTest, venueAssets);
  const result = standing(
    [
      {
        id: 'wallet',
        label: (answered.length > 0 ? answered : networks).map(({ name }) => name).join(', '),
        read: walletRead,
        test: isTestBuild(),
      },
      { id: 'venue', label: names.venue, read: venueRead, test: names.venueTest },
      ...(partner.state === 'none' || !partnerRead
        ? []
        : [
            {
              id: 'partner' as const,
              label: partner.state === 'read' ? partner.label : '',
              test: isTestBuild(),
              read: partnerRead,
            },
          ]),
      ...(movingRead ? [{ id: 'moving' as const, label: names.venue, read: movingRead, test: names.venueTest }] : []),
    ],
    failed ? null : (prices ?? 'reading'),
    unit,
    venueQuotes,
  );
  return { wallet, networks, reloadWallet, venue, partner, withdrawals, standing: result, pricesFailed: failed, prices };
}
