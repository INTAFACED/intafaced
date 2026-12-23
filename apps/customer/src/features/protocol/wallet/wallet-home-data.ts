import { useMemo } from 'react';
import { formatAmount, mul, parseAmount } from '@intafaced/money-math';
import { BANK_CARDS_LIST } from '@intafaced/contracts/bank-cards-procedures';
import type { VenueDeposit, VenueWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { useResource } from '../../../shared/resource';
import { venueLines, walletLines, walletRowKey, useStanding, venueWithdrawalLines, type SourceLine, type WalletNetwork } from '../../money';
import { useApi, useSession } from '../../session';
import { venueApi, type VenueFill, type VenueUp } from '../../trade';
import { networkLabel } from '../blockers';
import { createExplorerApi } from '../explorer/explorer-api';
import { createVenueAccountApi, depositCoin } from '../venue-wallet/venue-account-api';
import { nativeCurrency } from './transfer';
import { usePolled } from './use-polled';

const MOVES_EVERY_MS = 5_000;
const RECENT_MOVES = 3;
const PRICE_EVERY_MS = 30_000;
const ALL_FILLS_SINCE = new Date(0).toISOString();

export interface HeldRow {
  symbol: string;
  token: string | null;
  amount: string | null;
  valueUsd: string | null;
  /** Set when the coin sits on another network than the one this page reads. */
  network?: string;
}

export type Held =
  { state: 'reading' } | { state: 'unread' } | { state: 'read'; asOf: string; coin: HeldRow; gas: HeldRow; others: HeldRow[] };

function usePerpBid(asset: string, venueOn: boolean): string | null {
  const { api } = useSession();
  const read = usePolled(
    (signal) => (venueOn ? venueApi(api).bestPrices(`${asset}-PERP`, signal) : Promise.resolve(null)),
    `wallet-home:bid:${venueOn}:${asset}`,
    PRICE_EVERY_MS,
  );
  return read.data?.value.bid ?? null;
}

/** What the venue paid out to this wallet on another network than its own: the person's money, wherever it landed. */
function landedElsewhere(
  networks: readonly WalletNetwork[],
  chainId: number,
  payouts: readonly { chainId: number; token: string }[] | undefined,
) {
  return networks.flatMap(({ chainId: on, name, data }) =>
    on === chainId || !data?.ok
      ? []
      : data.rows
          .filter((row) => payouts?.some((to) => to.chainId === on && to.token.toLowerCase() === row.token?.toLowerCase()))
          .map((row) => ({ on, network: name, row })),
  );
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
  const { wallet, networks, standing, partner } = read;
  const valued = standing.parts.find((part) => part.id === 'wallet')?.rows ?? [];
  const data = wallet.data;
  const gasSymbol = nativeCurrency(chainId)?.symbol ?? 'ETH';
  const gasBid = usePerpBid(gasSymbol, venue !== null);
  const held: Held = !data
    ? { state: wallet.failure ? 'unread' : 'reading' }
    : !data.ok
      ? { state: 'unread' }
      : (() => {
          const paid = deposit?.chainId === chainId ? deposit : null;
          const coinSymbol = paid ? depositCoin(paid) : 'USDC';
          const valueOf = (token: string | null) => valued.find((row) => row.key === walletRowKey(chainId, token))?.valueUsd ?? null;
          const coinRow = data.rows.find((row) =>
            paid ? row.token?.toLowerCase() === paid.token.toLowerCase() : row.symbol === coinSymbol && row.token !== null,
          );
          const gasRow = data.rows.find((row) => row.token === null);
          const nothing = (asked: boolean, symbol: string) => (asked && !data.unread.includes(symbol) ? '0' : null);
          const rowOf = (row: (typeof data.rows)[number] | undefined, symbol: string, asked: boolean): HeldRow => ({
            symbol,
            token: row?.token ?? null,
            amount: row?.amount ?? nothing(asked, symbol),
            valueUsd: row ? valueOf(row.token) : null,
          });
          const gas = rowOf(gasRow, gasSymbol, nativeCurrency(chainId) !== null);
          const gasUsd =
            gas.amount === null
              ? null
              : !/[1-9]/.test(gas.amount)
                ? '0'
                : (gas.valueUsd ?? (gasBid === null ? null : formatAmount(mul(parseAmount(gas.amount), parseAmount(gasBid)))));
          return {
            state: 'read' as const,
            asOf: data.asOf,
            coin: rowOf(coinRow, coinSymbol, paid !== null),
            gas: { ...gas, valueUsd: gasUsd },
            others: [
              ...data.rows.filter((row) => row !== coinRow && row !== gasRow).map((row) => ({ ...row, valueUsd: valueOf(row.token) })),
              ...landedElsewhere(networks, chainId, venue?.withdrawalNetworks).map(({ on, network, row }) => ({
                ...row,
                network,
                valueUsd: valued.find((held) => held.key === walletRowKey(on, row.token))?.valueUsd ?? null,
              })),
            ],
          };
        })();
  const trading = standing.parts.find((part) => part.id === 'venue');
  return {
    held,
    reload: wallet.reload,
    partner,
    spendingUsd: standing.parts.find((part) => part.id === 'partner')?.valueUsd ?? null,
    trading: venue && trading ? { state: trading.state, valueUsd: trading.valueUsd } : null,
  };
}

export function useTraded(address: string, venueOn: boolean): boolean | null {
  const { api } = useSession();
  const { resource } = useResource<{ value: readonly VenueFill[] }>(
    (signal) =>
      venueOn ? venueApi(api).fills(address, ALL_FILLS_SINCE, signal) : Promise.resolve({ ok: true as const, data: { value: [] } }),
    `wallet-home:fills:${venueOn}:${address.toLowerCase()}`,
  );
  return resource.status === 'ready' ? resource.data.value.length > 0 : null;
}

export type WalletMove = SourceLine & { name: 'toTrading' | 'fromTrading' | 'received' | 'sent' };
export type WalletMoves =
  | { state: 'reading' }
  | { state: 'unread' }
  | { state: 'read'; lines: WalletMove[]; depositing: VenueDeposit | null; withdrawing: VenueWithdrawal | null };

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
  const known = new Set(venue.map((line) => line.ref.toLowerCase()));
  const own = indexed
    .filter((line) => !known.has(line.ref.toLowerCase()))
    .map((line) => ({ ...line, name: line.direction === 'in' ? ('received' as const) : ('sent' as const) }));
  return [...venue, ...own].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}

export function useWalletMoves(address: string, chainId: number, venueOn: boolean, limit = RECENT_MOVES): WalletMoves {
  const transport = useApi();
  const account = useMemo(() => createVenueAccountApi(transport), [transport]);
  const explorer = useMemo(() => createExplorerApi(transport), [transport]);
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
  const chain = usePolled((signal) => explorer.addressTxs(chainId, address, signal), `wallet-home:chain-moves:${key}`, MOVES_EVERY_MS);
  if (!venue.data && !chain.data) return { state: venue.failure && chain.failure ? 'unread' : 'reading' };
  if (!venue.data && !venue.failure) return { state: 'reading' };
  const deposits = venue.data?.deposits ?? [];
  const withdrawals = venue.data?.withdrawals ?? [];
  const lines = walletMoves(
    address,
    deposits,
    withdrawals,
    chain.data ? walletLines(chain.data.rows, networkLabel(chainId).name) : [],
    limit,
  );
  if (lines.length === 0 && (venue.failure || (!chain.data && !chain.failure))) return { state: venue.failure ? 'unread' : 'reading' };
  return {
    state: 'read',
    lines,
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
