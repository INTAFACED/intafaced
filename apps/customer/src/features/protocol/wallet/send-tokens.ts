import { useMemo } from 'react';
import type { VenueWithdrawalNetwork } from '@intafaced/contracts/protocol-venue-account';
import { useResource } from '../../../shared/resource';
import { readWallet } from '../../money';
import { useApi } from '../../session';
import { useVenueMode } from '../../trade';
import { createProtocolApi } from '../api';
import { useOwnerReader } from '../embedded-wallet/use-owner-chain-read';
import { depositCoin, type VenueDepositRoute } from '../venue-wallet/venue-account-api';
import { APP_CHAIN_ID } from './eip1193';
import { nativeCurrency, sameAddress, toBaseUnits, tokenLabel, type Destination } from './transfer';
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
}

type PoolToken = { address: string; name: string; symbol: string; decimals: number };

const nativeToken = (chainId: number): SendToken[] => {
  const native = nativeCurrency(chainId);
  if (!native) return [];
  const id = chainId === APP_CHAIN_ID ? 'native' : `${chainId}:native`;
  return [{ id, chainId, address: null, symbol: native.symbol, label: native.symbol, name: native.symbol, decimals: native.decimals }];
};

function sendTokens(
  pools: readonly PoolToken[],
  deposit: VenueDepositRoute | null,
  payouts: readonly VenueWithdrawalNetwork[],
): SendToken[] {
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
  return { held, reload: read.reload };
}

export function useHoldings(owner: string, tokens: SendToken[]) {
  const here = useMemo(() => tokens.filter((token) => token.chainId === APP_CHAIN_ID), [tokens]);
  const there = useMemo(() => tokens.filter((token) => token.chainId !== APP_CHAIN_ID), [tokens]);
  const onApp = useHeldOn(owner, APP_CHAIN_ID, here);
  const onVenue = useHeldOn(owner, there[0]?.chainId ?? APP_CHAIN_ID, there);
  return {
    held: (token: SendToken): Holding => (token.chainId === APP_CHAIN_ID ? onApp.held(token) : onVenue.held(token)),
    reload: () => {
      onApp.reload();
      onVenue.reload();
    },
  };
}

const isZero = (held: Holding) => typeof held === 'string' && !/[1-9]/.test(held);

export const isOffered = (token: SendToken, held: Holding, chosen: SendToken | null): boolean =>
  !token.onlyIfHeld || token.id === chosen?.id || (held !== undefined && !isZero(held));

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
