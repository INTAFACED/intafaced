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
/** Several reads in one question, with an answer for each in their order. One that nobody answered is undefined. */
export type NodeReadAll = (asks: { method: 'eth_getBalance' | 'eth_call'; params: unknown[] }[]) => Promise<readonly unknown[]>;

export interface WalletRow {
  symbol: string;
  token: string | null;
  amount: string;
}

export type WalletRead =
  | {
      ok: true;
      chainId: number;
      address: string;
      block: string;
      asOf: string;
      rows: WalletRow[];
      unread: string[];
      /** The address of each coin in `unread`, in the same order: two coins can go by one name. */
      missed?: (string | null)[];
    }
  | { ok: false };

/** External: `balanceOf(owner)` calldata: the ERC-20 selector, then the address left-padded to one word. */
function balanceOfData(owner: string): string {
  return `0x70a08231${owner.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
}

const word = (answer: unknown): bigint | null =>
  typeof answer === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(answer) ? BigInt(answer) : null;

/** With `readAll` its coins are one question, and without it one each: a wallet in the browser takes only one at a time. */
export async function readWallet(
  read: NodeRead,
  chainId: number,
  address: string,
  tokens: WalletToken[],
  readAll: NodeReadAll = (asks) => Promise.all(asks.map(({ method, params }) => read(method, params).catch(() => undefined))),
): Promise<WalletRead> {
  const block = (await read('eth_getBlockByNumber', ['latest', false]).catch(() => null)) as {
    number?: unknown;
    timestamp?: unknown;
  } | null;
  const number = word(block?.number ?? null);
  const time = word(block?.timestamp ?? null);
  if (number === null || time === null) return { ok: false };
  const at = `0x${number.toString(16)}`;
  const asks = tokens.map((token) =>
    token.address === null
      ? { method: 'eth_getBalance' as const, params: [address, at] }
      : { method: 'eth_call' as const, params: [{ to: token.address, data: balanceOfData(address) }, at] },
  );
  const answers = await readAll(asks).catch((): unknown[] => []);
  const rows: WalletRow[] = [];
  const unread: string[] = [];
  const missed: (string | null)[] = [];
  tokens.forEach((token, i) => {
    const units = word(answers[i]);
    if (units === null) {
      unread.push(token.symbol);
      missed.push(token.address);
    } else if (units > 0n) rows.push({ symbol: token.symbol, token: token.address, amount: exactUnits(units.toString(), token.decimals) });
  });
  return { ok: true, chainId, address, block: number.toString(), asOf: new Date(Number(time) * 1000).toISOString(), rows, unread, missed };
}
