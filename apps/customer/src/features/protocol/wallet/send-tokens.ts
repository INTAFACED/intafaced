import { useMemo, useState } from 'react';
import type { VenueWithdrawalNetwork } from '@intafaced/contracts/protocol-venue-account';
import { useResource } from '../../../shared/resource';
import { readWallet } from '../../money';
import { useApi } from '../../session';
import { useVenueMode } from '../../trade';
import { createProtocolApi } from '../api';
import { useOwnerReader } from '../embedded-wallet/use-owner-chain-read';
import { depositCoin, type VenueDepositRoute } from '../venue-wallet/venue-account-api';
import { APP_CHAIN_ID } from './eip1193';
import type { walletCopy } from './copy';
import { nativeCurrency, sameAddress, sameName, shortContract, toBaseUnits, tokenLabel, type Destination } from './transfer';
import { usePolled } from './use-polled';

const HELD_EVERY_MS = 15_000;
const NO_PAYOUTS: readonly VenueWithdrawalNetwork[] = [];

export interface SendToken {
  id: string;
  chainId: number;
  address: string | null;
  symbol: string;
  label: string;
  name: string;
  decimals: number;
  onlyIfHeld?: boolean;
  /** A practice coin of our own pools: a balance that can't be read is no reason to offer it. */
  practice?: boolean;
  /** The coin the trading account takes in. */
  taken?: boolean;
  /** What sets it apart from another coin of its name on its network, in words. */
  which?: string;
}

type PoolToken = { address: string; name: string; symbol: string; decimals: number };

/** What our own pools' practice coins are called: "TEST Token A", or "TEST USDC" for the beta's USDC, which goes by its symbol. */
const PRACTICE_NAME = /^TEST /;
const poolName = (pool: PoolToken): string => (pool.name.replace(PRACTICE_NAME, '') === pool.symbol ? pool.symbol : pool.name);

const nativeToken = (chainId: number): SendToken[] => {
  const native = nativeCurrency(chainId);
  if (!native) return [];
  const id = chainId === APP_CHAIN_ID ? 'native' : `${chainId}:native`;
  return [{ id, chainId, address: null, symbol: native.symbol, label: native.symbol, name: native.symbol, decimals: native.decimals }];
};

function sendTokens(
  listedPools: readonly PoolToken[],
  deposit: VenueDepositRoute | null,
  payouts: readonly VenueWithdrawalNetwork[],
): SendToken[] {
  const pools = listedPools.map((pool) => ({ ...pool, name: poolName(pool) }));
  const listed = deposit?.chainId === APP_CHAIN_ID && pools.some((pool) => sameAddress(pool.address, deposit.token));
  const coin: SendToken[] =
    deposit && !listed
      ? [
          {
            id: deposit.chainId === APP_CHAIN_ID ? deposit.token : `${deposit.chainId}:${deposit.token}`,
            chainId: deposit.chainId,
            address: deposit.token,
            symbol: depositCoin(deposit),
            label: depositCoin(deposit),
            name: depositCoin(deposit),
            decimals: deposit.tokenDecimals,
            taken: true,
          },
        ]
      : [];
  return [
    ...nativeToken(APP_CHAIN_ID),
    ...pools.map((pool) => ({
      ...pool,
      id: pool.address,
      chainId: APP_CHAIN_ID,
      label: tokenLabel(pool, pools),
      onlyIfHeld: !(listed && sameAddress(pool.address, deposit?.token ?? null)),
      taken: listed && sameAddress(pool.address, deposit?.token),
      practice: PRACTICE_NAME.test(pool.name),
    })),
    ...(deposit && deposit.chainId !== APP_CHAIN_ID ? nativeToken(deposit.chainId) : []),
    ...coin,
    // What a withdrawal arrived as, where that is another token than the one the venue takes in.
    ...payouts
      .filter((to) => deposit !== null && [APP_CHAIN_ID, deposit.chainId].includes(to.chainId) && !sameAddress(to.token, deposit.token))
      .filter((to) => to.chainId !== APP_CHAIN_ID || !pools.some((pool) => sameAddress(pool.address, to.token)))
      .map((to) => {
        const symbol = deposit ? depositCoin(deposit) : 'USDC';
        const id = to.chainId === APP_CHAIN_ID ? to.token : `${to.chainId}:${to.token}`;
        return {
          id,
          chainId: to.chainId,
          address: to.token,
          symbol,
          label: `${symbol} (${to.network})`,
          name: symbol,
          decimals: to.tokenDecimals,
          onlyIfHeld: true,
        };
      }),
  ];
}

/**
 * Coins of one name on one network are different coins with different contracts, so each says which it is: whether the trading
 * account takes it, or its contract where that doesn't settle it. A coin alone under its name keeps the plain name.
 */
export function tellApart(offered: readonly SendToken[], t: ReturnType<typeof walletCopy.forLocale>['t']): SendToken[] {
  return offered.map((token) => {
    const alike = offered.filter((other) => other.chainId === token.chainId && sameName(other, token));
    if (alike.length < 2 || token.address === null) return token;
    const settled = token.taken || (alike.length === 2 && alike.some((other) => other.taken));
    const which = settled ? t(token.taken ? 'sendTokenTaken' : 'sendTokenNotTaken') : shortContract(token.address);
    const name = t('sendTokenIs', { token: token.name, which });
    return { ...token, name, label: name, which };
  });
}

export interface SendTokenList {
  tokens: SendToken[];
  state: 'reading' | 'partly' | 'read';
}

export function useSendTokens(): SendTokenList {
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const pairs = useResource((signal) => api.ammPairs(signal), 'send:pairs').resource;
  const venue = useVenueMode();
  const up = venue.mode === 'on' && venue.status.available ? venue.status : null;
  const deposit = up?.deposit ?? null;
  const payouts = up?.withdrawalNetworks ?? NO_PAYOUTS;
  const pools = pairs.status === 'ready' ? pairs.data.tokens : null;
  const tokens = useMemo(() => sendTokens(pools ?? [], deposit, payouts), [pools, deposit, payouts]);
  const unread = pairs.status === 'failed' || (venue.mode === 'checking' && venue.retrying === true);
  const reading = pairs.status === 'loading' || (venue.mode === 'checking' && !venue.retrying);
  return { tokens, state: reading ? 'reading' : unread ? 'partly' : 'read' };
}

export type Holding = string | null | undefined;

const NOTHING_SEEN: ReadonlySet<string> = new Set();

function useHeldOn(owner: string, chainId: number, tokens: SendToken[]) {
  const reader = useOwnerReader(owner, chainId);
  const read = usePolled(
    async () =>
      !owner || !reader || tokens.length === 0
        ? null
        : { ok: true as const, data: await readWallet((method, params) => reader.read(method, params), chainId, owner, tokens) },
    `send:held:${owner}:${chainId}:${reader?.via ?? ''}:${tokens.map((token) => token.id).join(',')}`,
    HELD_EVERY_MS,
    'foreground',
  );
  const held = (token: SendToken): Holding => {
    if (!read.data) return undefined;
    if (!read.data.ok) return null;
    const row = read.data.rows.find((entry) => (token.address === null ? entry.token === null : sameAddress(entry.token, token.address)));
    return row ? row.amount : read.data.unread.includes(token.symbol) ? null : '0';
  };
  // What this wallet was read to hold stays offered when a later read fails, so no money drops out of sight.
  const [seen, setSeen] = useState(NOTHING_SEEN);
  const keyOf = (address: string | null) => `${owner}:${address ?? ''}`.toLowerCase();
  const found = read.data?.ok ? read.data.rows.map((row) => keyOf(row.token)).filter((key) => !seen.has(key)) : [];
  if (found.length > 0) setSeen(new Set([...seen, ...found]));
  return { held, seen: (token: SendToken) => seen.has(keyOf(token.address)), elsewhere: reader?.via === 'none', reload: read.reload };
}

export function useHoldings(owner: string, tokens: SendToken[]) {
  const here = useMemo(() => tokens.filter((token) => token.chainId === APP_CHAIN_ID), [tokens]);
  const there = useMemo(() => tokens.filter((token) => token.chainId !== APP_CHAIN_ID), [tokens]);
  const onApp = useHeldOn(owner, APP_CHAIN_ID, here);
  const onVenue = useHeldOn(owner, there[0]?.chainId ?? APP_CHAIN_ID, there);
  const on = (token: SendToken) => (token.chainId === APP_CHAIN_ID ? onApp : onVenue);
  const offers = (token: SendToken, chosen: SendToken | null) => isOffered(token, on(token).held(token), chosen, on(token).seen(token));
  return {
    held: (token: SendToken): Holding => on(token).held(token),
    offers,
    /** The first coin left out because its balance can't be read, and whether that is because the wallet is on another network. */
    leftOut: (chosen: SendToken | null) => {
      const token = tokens.find((entry) => on(entry).held(entry) === null && !offers(entry, chosen));
      return token ? { chainId: token.chainId, elsewhere: on(token).elsewhere } : null;
    },
    reload: () => {
      onApp.reload();
      onVenue.reload();
    },
  };
}

const isZero = (held: Holding) => typeof held === 'string' && !/[1-9]/.test(held);

function isOffered(token: SendToken, held: Holding, chosen: SendToken | null, seen: boolean): boolean {
  if (!token.onlyIfHeld || token.id === chosen?.id) return true;
  return held === null ? !token.practice || seen : held !== undefined && !isZero(held);
}

export type SendStop =
  | { why: 'wallet' | 'network' | 'gas' | 'askedReading' | 'askedUnread' | 'askedUnknown' | 'token' | 'amount' | 'to' }
  | { why: 'decimals'; decimals: number }
  | { why: 'short'; held: string };

export function sendStop(input: {
  connected: boolean;
  onNetwork: boolean;
  asked: boolean;
  list: SendTokenList['state'];
  token: SendToken | null;
  held: Holding;
  gas: Holding;
  amount: string;
  destination: Destination['kind'];
}): SendStop | null {
  const { token, held, amount } = input;
  if (!input.connected) return { why: 'wallet' };
  if (!token && input.asked)
    return { why: input.list === 'reading' ? 'askedReading' : input.list === 'partly' ? 'askedUnread' : 'askedUnknown' };
  if (!token) return { why: 'token' };
  if (typeof held === 'string' && isZero(held)) return { why: 'short', held };
  if (!input.onNetwork) return { why: 'network' };
  if (isZero(input.gas)) return { why: 'gas' };
  if (amount.trim() === '') return { why: 'amount' };
  const units = toBaseUnits(amount, token.decimals);
  if (units === null) return { why: 'decimals', decimals: token.decimals };
  if (typeof held === 'string' && units > (toBaseUnits(held, token.decimals) ?? 0n)) return { why: 'short', held };
  return input.destination === 'empty' ? { why: 'to' } : null;
}
