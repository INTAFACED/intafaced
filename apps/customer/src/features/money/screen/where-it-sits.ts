import { APP_CHAIN_ID, depositCoin, exactUnits, type VenueDepositRoute } from '../../protocol/plain';
import type { VenueWithdrawalNetwork } from '@intafaced/contracts/protocol-venue-account';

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
