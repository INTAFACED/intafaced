import { formatAmount, parseAmount } from '../../../shared/money';
import { collateralPar } from './standing';
import { APP_CHAIN_ID, depositCoin, exactUnits, type VenueDepositRoute } from '../../protocol/plain';
import type { VenueWithdrawalNetwork } from '@intafaced/contracts/protocol-venue-account';
import { isPractice } from '../../../shared/practice';

export interface WalletToken {
  address: string | null;
  symbol: string;
  decimals: number;
}

export function walletTokens(
  native: { symbol: string; decimals: number } | null,
  list: { status: 'loading' } | { status: 'ready'; data: { tokens: readonly WalletToken[] } } | { status: 'failed' },
  venue: { chainId: number; deposit: VenueDepositRoute | null; payouts?: readonly VenueWithdrawalNetwork[] },
): WalletToken[] | null {
  const swapsHere = venue.chainId === APP_CHAIN_ID;
  if (swapsHere && list.status === 'loading') return null;
  const listed = swapsHere && list.status === 'ready' ? list.data.tokens : [];
  const paid = venue.deposit?.chainId === venue.chainId ? venue.deposit : null;
  const unlisted = paid && !listed.some((token) => token.address?.toLowerCase() === paid.token.toLowerCase()) ? paid : null;
  const known = new Set([...listed.map((token) => token.address?.toLowerCase()), paid?.token.toLowerCase()]);
  // External: a venue may pay out another token than it takes in, on another network than its own (Hyperliquid's test bridge has its own test USDC). It pays out only the coin it takes in.
  const payouts = (venue.payouts ?? []).filter((to) => to.chainId === venue.chainId && !known.has(to.token.toLowerCase()));
  return [
    ...(native ? [{ address: null, symbol: native.symbol, decimals: native.decimals }] : []),
    ...listed.map((token) => ({ address: token.address, symbol: token.symbol, decimals: token.decimals })),
    ...(unlisted ? [{ address: unlisted.token, symbol: depositCoin(unlisted), decimals: unlisted.tokenDecimals }] : []),
    ...payouts.map((to) => ({
      address: to.token,
      symbol: venue.deposit ? depositCoin(venue.deposit) : 'USDC',
      decimals: to.tokenDecimals,
    })),
  ];
}

export type NodeRead = (method: 'eth_getBlockByNumber' | 'eth_getBalance' | 'eth_call', params: unknown[]) => Promise<unknown>;

export interface WalletRow {
  symbol: string;
  token: string | null;
  amount: string;
}

export type WalletRead =
  { ok: true; chainId: number; address: string; block: string; asOf: string; rows: WalletRow[]; unread: string[] } | { ok: false };

/**
 * The wallet on one of the networks it uses. `unlisted`: the list of coins on that network could not be read.
 * `asked: false`: nothing here can read that network for this wallet, such as a browser wallet that is on another one.
 */
export interface WalletNetwork {
  chainId: number;
  name: string;
  data: WalletRead | null;
  unlisted: boolean;
  asked: boolean;
}

export type WalletHoldings =
  | { state: 'reading' }
  | { state: 'unread' }
  | { state: 'read'; asOf: string; rows: Array<WalletRow & { key: string }>; missing: string[]; elsewhere: string[]; anyMissing: boolean };

/** Whether `unknown` (a part's `missing`) names this coin, alone or with its network after it. */
export const tokenUnread = (unknown: readonly string[], asset: string): boolean =>
  unknown.some((entry) => entry === asset || entry.startsWith(`${asset} (`));

export const walletRowKey = (chainId: number, token: string | null): string => `${chainId}:${token ?? 'native'}`;

/** The first network is the venue's. What is not known on another one is named in `elsewhere`, so it never hides what was read here.
 * `anyMissing`: the venue's network, or its list of coins, was not read, so any coin may be missing and not only the named ones. */
export function walletHoldings(networks: readonly WalletNetwork[]): WalletHoldings {
  if (networks.some(({ data, asked }) => asked && data === null)) return { state: 'reading' };
  const read = networks.flatMap(({ chainId, data }) => (data?.ok ? [{ chainId, data }] : []));
  const oldest = read.reduce<string | null>(
    (min, { data: { asOf } }) => (min === null || Date.parse(asOf) < Date.parse(min) ? asOf : min),
    null,
  );
  if (oldest === null) return { state: 'unread' };
  const unknown = networks.map(({ name, data, unlisted }) => {
    if (!data?.ok) return [name];
    return [...data.unread.map((symbol) => (networks.length > 1 ? `${symbol} (${name})` : symbol)), ...(unlisted ? [name] : [])];
  });
  return {
    state: 'read',
    asOf: oldest,
    rows: read.flatMap(({ chainId, data }) => data.rows.map((row) => ({ ...row, key: walletRowKey(chainId, row.token) }))),
    missing: unknown[0] ?? [],
    elsewhere: unknown.slice(1).flat(),
    anyMissing: !networks[0]?.data?.ok || networks[0].unlisted,
  };
}

/** External: `balanceOf(owner)` calldata: the ERC-20 selector, then the address left-padded to one word. */
function balanceOfData(owner: string): string {
  return `0x70a08231${owner.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
}

const word = (answer: unknown): bigint | null =>
  typeof answer === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(answer) ? BigInt(answer) : null;

export async function readWallet(read: NodeRead, chainId: number, address: string, tokens: WalletToken[]): Promise<WalletRead> {
  const block = (await read('eth_getBlockByNumber', ['latest', false]).catch(() => null)) as {
    number?: unknown;
    timestamp?: unknown;
  } | null;
  const number = word(block?.number ?? null);
  const time = word(block?.timestamp ?? null);
  if (number === null || time === null) return { ok: false };
  const at = `0x${number.toString(16)}`;
  const answers = await Promise.all(
    tokens.map((token) =>
      (token.address === null
        ? read('eth_getBalance', [address, at])
        : read('eth_call', [{ to: token.address, data: balanceOfData(address) }, at])
      ).then(word, () => null),
    ),
  );
  const rows: WalletRow[] = [];
  const unread: string[] = [];
  tokens.forEach((token, i) => {
    const units = answers[i];
    if (units === null || units === undefined) unread.push(token.symbol);
    else if (units > 0n) rows.push({ symbol: token.symbol, token: token.address, amount: exactUnits(units.toString(), token.decimals) });
  });
  return { ok: true, chainId, address, block: number.toString(), asOf: new Date(Number(time) * 1000).toISOString(), rows, unread };
}

export interface VenueBalanceRow {
  asset: string;
  free: string;
  locked: string;
  total: string;
  lockedBy?: { inOrders: string; margin: string; staked: string; delegated?: string; unstaking?: string };
  marginFor?: { amount: string; positions: PositionMargin[] };
}
export interface PositionMargin {
  symbol: string;
  side: 'long' | 'short';
  margin: string;
}
export interface VenueOrderLock {
  venueOrderId: string | null;
  venueClientOrderId: string | null;
  symbol: string;
  side: 'buy' | 'sell';
  locked: string;
  lockedAsset: string;
}

export interface VenueRow extends VenueBalanceRow {
  withdrawable: string;
  orders: Array<{ id: string; symbol: string; side: 'buy' | 'sell'; locked: string }>;
  split: { inOrders: string; collateral: string; stake: string; delegated?: string; unstaking?: string } | null;
}

const isZero = (decimal: string) => !/[1-9]/.test(decimal);

export function venueRows(
  balances: VenueBalanceRow[],
  orders: VenueOrderLock[],
  summary?: { asset: string; withdrawable?: string } | null,
  worth?: { asset: string; amount: string } | null,
): VenueRow[] {
  const practice = isPractice();
  /** An account with one USDC balance has no `USDC-PERP` row: what its perp orders lock is locked in that USDC. */
  const heldIn = ({ lockedAsset }: VenueOrderLock) =>
    balances.some((row) => row.asset === lockedAsset) ? lockedAsset : (collateralPar(lockedAsset) ?? lockedAsset);
  return balances
    .filter((row) => !isZero(row.total) || (worth?.asset === row.asset && !isZero(worth.amount)))
    .map(({ lockedBy, ...row }) => ({
      ...row,
      withdrawable: practice ? '0' : summary?.asset === row.asset && summary.withdrawable !== undefined ? summary.withdrawable : row.free,
      split: lockedBy
        ? {
            inOrders: lockedBy.inOrders,
            collateral: lockedBy.margin,
            stake: lockedBy.staked,
            ...(lockedBy.delegated !== undefined ? { delegated: lockedBy.delegated } : {}),
            ...(lockedBy.unstaking !== undefined ? { unstaking: lockedBy.unstaking } : {}),
          }
        : null,
      orders: orders
        .filter((order) => heldIn(order) === row.asset && !isZero(order.locked))
        .map((order) => ({
          id: order.venueClientOrderId ?? order.venueOrderId ?? '',
          symbol: order.symbol,
          side: order.side,
          locked: order.locked,
        })),
    }));
}

const LOCK_ROUNDING_SHARE = 10_000n;

const least = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * What holds a lock. `margin` is what the venue says the positions use, never more: what it holds for them beyond that is `beyond`.
 * Their margin comes first, then the open orders, then `beyond`, then the `rest` nobody explains. Together they are the lock, give
 * or take the venue's own rounding. `uses` is the positions' margin where the lock falls short of it, and null otherwise.
 */
export function lockHolders(row: Pick<VenueRow, 'locked' | 'orders' | 'marginFor' | 'split'>): {
  margin: string;
  beyond: string;
  byOrders: string;
  rest: string;
  uses: string | null;
} {
  const locked = parseAmount(row.locked);
  const isRounding = (amount: bigint) => (amount < 0n ? -amount : amount) * LOCK_ROUNDING_SHARE < locked;
  const kept = least(locked, parseAmount(row.split?.collateral ?? row.marginFor?.amount ?? '0'));
  const positions = row.marginFor?.positions ?? [];
  const used = positions.length > 0 ? positions.reduce((sum, position) => sum + parseAmount(position.margin), 0n) : kept;
  const orders = row.split ? parseAmount(row.split.inOrders) : row.orders.reduce((sum, order) => sum + parseAmount(order.locked), 0n);
  let byOrders = least(locked - least(kept, used), orders);
  let beyond = least(kept, locked - byOrders) - used;
  if (isRounding(beyond)) beyond = 0n;
  const margin = beyond < 0n ? used + beyond : used;
  const uses = beyond < 0n ? formatAmount(used) : null;
  if (beyond < 0n) beyond = 0n;
  let rest = locked - margin - byOrders - beyond;
  if (isRounding(rest)) {
    if (byOrders > 0n) byOrders += rest;
    else if (beyond > 0n) beyond += rest;
    rest = 0n;
  }
  return {
    margin: formatAmount(margin),
    beyond: formatAmount(beyond),
    byOrders: formatAmount(byOrders),
    rest: formatAmount(rest),
    uses,
  };
}

export function shortOrderId(id: string): string {
  const tail = id.split(':').pop() ?? id;
  return tail.length > 10 ? tail.slice(-10) : tail;
}
