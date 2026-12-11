import type { Destination } from './contracts';

export function asksForWallet(search: string): boolean {
  const values = new URLSearchParams(search).getAll('to');
  return values.length === 1 && values[0] === 'wallet';
}

export const WALLET_NOT_CONNECTED = 'wallet.not_connected';

export type WalletFill =
  | { state: 'off' }
  | { state: 'checking' }
  | { state: 'none'; code: typeof WALLET_NOT_CONNECTED }
  | { state: 'filled'; address: string; chainId: number | null };

export function walletFill(
  asked: boolean,
  wallet: { status: 'restoring' | 'disconnected' | 'connecting' | 'connected'; address: string | null; chainId: number | null },
): WalletFill {
  if (!asked) return { state: 'off' };
  if (wallet.status === 'connecting' || wallet.status === 'restoring') return { state: 'checking' };
  if (wallet.status === 'connected' && wallet.address && /^0x[0-9a-fA-F]{40}$/.test(wallet.address))
    return { state: 'filled', address: wallet.address, chainId: wallet.chainId };
  return { state: 'none', code: WALLET_NOT_CONNECTED };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function walletSavedNetwork(
  book: readonly Destination[],
  assetId: string,
  address: string,
  offered: readonly { networkId: string }[],
): string | null {
  const networks = new Set(
    book
      .filter((row) => row.kind === 'crypto' && row.assetId === assetId && row.state !== 'archived' && same(row.ref, address))
      .map((row) => row.network ?? ''),
  );
  if (networks.size !== 1) return null;
  const [only] = networks;
  return only && offered.some((entry) => entry.networkId === only) ? only : null;
}

export function walletGone(before: WalletFill, now: WalletFill): boolean {
  if (before.state !== 'filled') return false;
  return now.state !== 'filled' || !same(before.address, now.address);
}
