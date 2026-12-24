import { useMemo } from 'react';
import { formatAmount, mul, parseAmount, sum } from '@intafaced/money-math';
import { BANK_CARDS_LIST } from '@intafaced/contracts/bank-cards-procedures';
import type { VenueDeposit, VenueWithdrawal, VenueWithdrawalNetwork } from '@intafaced/contracts/protocol-venue-account';
import { useResource } from '../../../shared/resource';
import {
  sameMove,
  coveredOn,
  venueLines,
  walletHoldings,
  walletRowKey,
  walletTokens,
  useStanding,
  useWalletTransfers,
  venueWithdrawalLines,
  type Covered,
  type SourceLine,
  type WalletNetwork,
} from '../../money';
import { marketName } from '../../../data';
import { useApi, useSession } from '../../session';
import { readFreshAnswer, venueApi, type VenueFill, type VenueUp } from '../../trade';
import { networkLabel } from '../blockers';
import { createVenueAccountApi, depositCoin, type VenueDepositRoute } from '../venue-wallet/venue-account-api';
import { nativeCurrency, sameAddress, tokenLabel } from './transfer';
import { usePolled } from './use-polled';

const MOVES_EVERY_MS = 5_000;
const RECENT_MOVES = 3;
const PRICE_EVERY_MS = 30_000;
const ALL_FILLS_SINCE = new Date(0).toISOString();

export interface HeldRow {
  key: string;
  symbol: string;
  token: string | null;
  network: string;
  amount: string | null;
  valueUsd: string | null;
}

/**
 * `coin` and `gas` are the venue's network's own two, listed also at zero. `others` is everything else the wallet holds, on any
 * network. `unread` names each network, or coin, that didn't answer. `held` adds up the coin, and the gas, over the networks;
 * null when nothing was found while something went unread.
 */
export type Held =
  | { state: 'reading' }
  | { state: 'unread' }
  | {
      state: 'read';
      asOf: string;
      coin: HeldRow;
      gas: HeldRow;
      others: HeldRow[];
      networks: string[];
      unread: string[];
      held: { coin: string | null; gas: string | null; gasUsd: string | null };
    };

export const isZero = (amount: string | null) => amount !== null && !/[1-9]/.test(amount);

/** Null when no row is known, and when the rows found hold nothing while others went unread: that is not a zero. */
export function totalOf(amounts: readonly (string | null)[], unread: boolean): string | null {
  const known = amounts.filter((amount) => amount !== null);
  if (known.length === 0) return null;
  const total = formatAmount(sum(known.map((amount) => parseAmount(amount))));
  return isZero(total) && (unread || known.length < amounts.length) ? null : total;
}

function heldOf(
  networks: readonly WalletNetwork[],
  deposit: VenueDepositRoute | null,
  valued: readonly { key?: string; valueUsd: string | null }[],
  gasBid: string | null,
): Held {
  const holdings = walletHoldings(networks);
  const here = networks[0];
  if (holdings.state !== 'read') return holdings;
  if (!here) return { state: 'unread' };
  const answer = here.data?.ok ? here.data : null;
  const paid = deposit?.chainId === here.chainId ? deposit : null;
  const native = nativeCurrency(here.chainId);
  const coinSymbol = paid ? depositCoin(paid) : 'USDC';
  const gasSymbol = native?.symbol ?? 'ETH';
  const usdOf = (key: string, symbol: string, token: string | null, amount: string) => {
    if (token === null && isZero(amount)) return '0';
    const read = valued.find((row) => row.key === key)?.valueUsd ?? null;
    if (read !== null || token !== null || symbol !== gasSymbol || gasBid === null) return read;
    return formatAmount(mul(parseAmount(amount), parseAmount(gasBid)));
  };
  const rows = networks.flatMap(({ chainId, name, data }) =>
    data?.ok
      ? data.rows.map(({ symbol, token, amount }): HeldRow => {
          const key = walletRowKey(chainId, token);
          return { key, symbol, token, network: name, amount, valueUsd: usdOf(key, symbol, token, amount) };
        })
      : [],
  );
  const own = answer ? rows.slice(0, answer.rows.length) : [];
  const listed = (row: HeldRow | undefined, symbol: string, token: string | null, asked: boolean): HeldRow => {
    if (row) return row;
    const amount = answer && asked && !answer.unread.includes(symbol) ? '0' : null;
    const valueUsd = amount !== null && token === null ? '0' : null;
    return { key: walletRowKey(here.chainId, token ?? symbol), symbol, token, network: here.name, amount, valueUsd };
  };
  const coinRow = own.find((row) =>
    paid ? row.token?.toLowerCase() === paid.token.toLowerCase() : row.symbol === coinSymbol && row.token !== null,
  );
  const gasRow = own.find((row) => row.token === null);
  const coin = listed(coinRow, coinSymbol, paid?.token ?? coinSymbol, paid !== null);
  const gas = listed(gasRow, gasSymbol, null, native !== null);
  const others = rows.filter((row) => row !== coinRow && row !== gasRow);
  const unread = [...holdings.missing, ...holdings.elsewhere];
  const coins = [coin, ...others.filter((row) => row.token !== null && row.symbol === coin.symbol)];
  const gases = [gas, ...others.filter((row) => row.token === null && row.symbol === gas.symbol)];
  const total = (list: readonly HeldRow[], of: 'amount' | 'valueUsd') =>
    totalOf(
      list.map((row) => row[of]),
      unread.length > 0,
    );
  return {
    state: 'read',
    asOf: holdings.asOf,
    coin,
    gas,
    others,
    networks: networks.filter(({ data }) => data?.ok).map(({ name }) => name),
    unread,
    held: {
      coin: total(coins, 'amount'),
      gas: total(gases, 'amount'),
      gasUsd: gases.some((row) => row.valueUsd === null) ? null : total(gases, 'valueUsd'),
    },
  };
}

/** One network of this wallet, and the coins to send there: only once it answered, because a coin nothing reads doesn't show up here. */
export type ReceiveOn = { chainId: number; network: string } & ({ state: 'reading' | 'unread' } | { state: 'read'; coins: string[] });

/**
 * On each network its own coin and the venue's, unless the read just now said that one couldn't be read, then what the wallet holds.
 * Anyone can open a pool with a token of any name, so a pool's token is named only once it is held, and with its contract when
 * another coin has that name.
 */
export function receivesOn(
  networks: readonly WalletNetwork[],
  deposit: VenueDepositRoute | null,
  payouts?: readonly VenueWithdrawalNetwork[],
): ReceiveOn[] {
  return networks.map(({ chainId, name: network, data, asked }) => {
    if (!data?.ok) return { chainId, network, state: asked && data === null ? 'reading' : 'unread' };
    const holds = (address: string | null) => data.rows.some((row) => row.token === address || sameAddress(row.token, address));
    const ours = walletTokens(nativeCurrency(chainId), { status: 'failed' }, { chainId, deposit, payouts }) ?? [];
    const read = ours.filter(({ address, symbol }) => holds(address) || !data.unread.includes(symbol));
    const named = (symbol: string, address: string | null) => ({ address: address ?? '', name: marketName(symbol) });
    const all = [
      ...ours.map(({ symbol, address }) => named(symbol, address)),
      ...data.rows
        .filter(({ token }) => token !== null && !ours.some(({ address }) => sameAddress(address, token)))
        .map(({ symbol, token }) => named(symbol, token)),
    ];
    const coins = [
      ...read.filter(({ address }) => address !== null).map(({ symbol }) => marketName(symbol)),
      ...read.filter(({ address }) => address === null).map(({ symbol }) => marketName(symbol)),
      ...all.slice(ours.length).map((coin) => tokenLabel(coin, all)),
    ];
    return coins.length > 0 ? { chainId, network, state: 'read', coins: [...new Set(coins)] } : { chainId, network, state: 'unread' };
  });
}

function usePerpBid(asset: string, venueOn: boolean): string | null {
  const { api } = useSession();
  const read = usePolled(
    (signal) => (venueOn ? venueApi(api).bestPrices(`${asset}-PERP`, signal) : Promise.resolve(null)),
    `wallet-home:bid:${venueOn}:${asset}`,
    PRICE_EVERY_MS,
  );
  return read.data?.value.bid ?? null;
}

export function useWalletHeld(address: string, chainId: number, venue: VenueUp | null) {
  const network = networkLabel(chainId).name;
  const deposit = venue?.deposit ?? null;
  const read = useStanding(
    address,
    chainId,
    {
      network,
      venue: venue?.venue.displayName ?? '',
      venueTest: venue?.test ?? false,
      deposit,
      withdrawalNetworks: venue?.withdrawalNetworks,
    },
    'USD',
  );
  const { networks, reloadWallet, standing, partner } = read;
  const valued = standing.parts.find((part) => part.id === 'wallet')?.rows ?? [];
  const gasBid = usePerpBid(nativeCurrency(chainId)?.symbol ?? 'ETH', venue !== null);
  const held = heldOf(networks, deposit, valued, gasBid);
  const receives = receivesOn(networks, deposit, venue?.withdrawalNetworks);
  const trading = standing.parts.find((part) => part.id === 'venue');
  return {
    held,
    receives,
    reload: reloadWallet,
    partner,
    spendingUsd: standing.parts.find((part) => part.id === 'partner')?.valueUsd ?? null,
    trading: venue && trading ? { state: trading.state, valueUsd: trading.valueUsd } : null,
  };
}

const knownTraded = new WeakMap<object, Set<string>>();

function rememberTraded(api: object, address: string): void {
  let set = knownTraded.get(api);
  if (!set) {
    set = new Set();
    knownTraded.set(api, set);
  }
  set.add(address);
}

export function useTraded(address: string, venueOn: boolean): boolean | null {
  const { api } = useSession();
  const lower = address.toLowerCase();
  const known = venueOn
    ? (readFreshAnswer<{ readonly value: readonly VenueFill[] }>(`f:${address}`, 60_000) ??
      readFreshAnswer<{ readonly value: readonly VenueFill[] }>(`f:${lower}`, 60_000))
    : null;
  if (known && known.value.length > 0) rememberTraded(api, lower);
  const alreadyTraded = venueOn && knownTraded.get(api)?.has(lower) === true;
  const { resource } = useResource<{ value: readonly VenueFill[] }>(async (signal) => {
    if (!venueOn) return { ok: true as const, data: { value: [] } };
    if (alreadyTraded) return { ok: true as const, data: { value: known?.value ?? [] } };
    const res = await venueApi(api).fills(address, ALL_FILLS_SINCE, signal);
    if (res.ok && res.data.value.length > 0) rememberTraded(api, lower);
    return res;
  }, `wallet-home:fills:${venueOn}:${lower}`);
  if (alreadyTraded) return true;
  return resource.status === 'ready' ? resource.data.value.length > 0 : null;
}

export type WalletMove = SourceLine & { name: 'toTrading' | 'fromTrading' | 'received' | 'sent' };
export type WalletMoves =
  | { state: 'reading' }
  | { state: 'unread' }
  | {
      state: 'read';
      lines: WalletMove[];
      /** The networks whose transfers were not read, so none of them are in `lines`. */
      unread: string[];
      covered: Covered[];
      depositing: VenueDeposit | null;
      withdrawing: VenueWithdrawal | null;
    };

function walletMoves(
  address: string,
  deposits: readonly VenueDeposit[],
  withdrawals: readonly (VenueWithdrawal & { askedAt: string })[],
  indexed: readonly SourceLine[],
  limit: number,
): WalletMove[] {
  const here = withdrawals.filter((w) => w.destination?.toLowerCase() === address.toLowerCase());
  const venue: WalletMove[] = [
    ...venueLines([], deposits, '').map((line) => ({ ...line, direction: 'out' as const, name: 'toTrading' as const })),
    ...venueWithdrawalLines(here, '').map((line) => ({ ...line, direction: 'in' as const, name: 'fromTrading' as const })),
  ];
  const known = new Map(venue.map((line) => [line.ref.toLowerCase(), line]));
  const own = indexed
    .filter((line) => {
      const same = known.get(line.ref.toLowerCase());
      return !same || !sameMove(line, same);
    })
    .map((line) => ({ ...line, name: line.direction === 'in' ? ('received' as const) : ('sent' as const) }));
  return [...venue, ...own].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}

export function useWalletMoves(address: string, chainId: number, venueOn: boolean, limit = RECENT_MOVES): WalletMoves {
  const transport = useApi();
  const account = useMemo(() => createVenueAccountApi(transport), [transport]);
  const key = `${chainId}:${venueOn}:${address.toLowerCase()}`;
  const venue = usePolled(
    async (signal) => {
      if (!venueOn) return { ok: true as const, data: { deposits: [], withdrawals: [] } };
      const [deposits, withdrawals] = await Promise.all([account.deposits(address, signal), account.withdrawals(address, signal)]);
      if (!deposits.ok && !withdrawals.ok) return deposits;
      return {
        ok: true as const,
        data: { deposits: deposits.ok ? deposits.data.value : [], withdrawals: withdrawals.ok ? withdrawals.data.value : [] },
      };
    },
    `wallet-home:venue-moves:${key}`,
    MOVES_EVERY_MS,
  );
  const { networks, lines: moved } = useWalletTransfers(address, chainId, MOVES_EVERY_MS);
  const waiting = networks.some((network) => network.state === 'reading');
  const answered = networks.some((network) => network.state === 'read' || network.state === 'unlisted');
  if (!venue.data && !answered) return { state: venue.failure && !waiting ? 'unread' : 'reading' };
  if (!venue.data && !venue.failure) return { state: 'reading' };
  const deposits = venue.data?.deposits ?? [];
  const withdrawals = venue.data?.withdrawals ?? [];
  const lines = walletMoves(address, deposits, withdrawals, moved, limit);
  if (lines.length === 0 && (venue.failure || waiting)) return { state: venue.failure ? 'unread' : 'reading' };
  return {
    state: 'read',
    lines,
    unread: networks.filter((network) => network.state === 'unread' || network.state === 'unlisted').map((network) => network.name),
    covered: coveredOn(networks),
    depositing: deposits.find((deposit) => deposit.status === 'confirming') ?? null,
    withdrawing: withdrawals.find((w) => w.status === 'pending' && w.destination?.toLowerCase() === address.toLowerCase()) ?? null,
  };
}

export function useSpendingCard(read: boolean): string | null {
  const api = useApi();
  const { resource } = useResource(
    (signal) => (read ? api.call(BANK_CARDS_LIST, { limit: 20 }, { signal }) : Promise.resolve({ ok: true as const, data: [] })),
    `wallet-home:cards:${read}`,
  );
  if (resource.status !== 'ready') return null;
  const cards = resource.data.filter((card) => card.panTail);
  return (cards.find((card) => card.status === 'active') ?? cards.find((card) => card.status === 'frozen'))?.panTail ?? null;
}
