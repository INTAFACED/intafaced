import { announce } from '../../features/protocol/embedded-wallet/embedded-provider';
import { runSignRequest, type SignRequest, type SignResult } from '../../features/protocol/plain';
import type { DiscoveredWallet } from '../../shared/eip1193';
import { made, wallet, walletNow } from './services';

const OWN = 'INTAFACED wallet';
/** Once a page: a person who closes their wallet keeps it closed. */
let opened = false;
/** The one we announced ourselves. Any extension can take its name, so only this very provider counts as ours. */
let ours: DiscoveredWallet['provider'] | null = null;

/** The wallet INTAFACED made for this person stands beside the ones their browser brings, as in every other wallet list. */
async function offer(): Promise<void> {
  const own = made.read();
  if (!own?.provider || !own.wallet) return;
  const { announcedWallet } = await import('../../features/protocol/embedded-wallet/announced-wallet');
  const one = announcedWallet(own.provider, own.wallet, OWN);
  if (!one) return;
  ours = one.provider;
  announce(window, one);
  // the wallet we made for them asks nothing to open: it signs nothing by itself, so nobody has to press for it
  if (walletNow.read().status === 'disconnected' && !opened) {
    opened = true;
    await wallet.connect(one);
  }
}

export const connected = (): string | null => walletNow.read().address?.toLowerCase() ?? null;

/** Their own made wallet when there is one, else the only other one. More than one other: the person picks. */
export function suggested(): DiscoveredWallet | null {
  const { wallets } = walletNow.read();
  return wallets.find((one) => one.provider === ours) ?? (wallets.length === 1 ? wallets[0]! : null);
}

export async function connect(): Promise<void> {
  await offer();
  const one = suggested();
  if (one) await wallet.connect(one);
}

export async function sign(request: SignRequest, chainId: number): Promise<SignResult> {
  const { connected: held, address, chainId: on } = walletNow.read();
  if (!held || !address) return { status: 'failed', reason: 'not_connected', message: 'No wallet is connected.' };
  if (on !== chainId) await wallet.switchNetwork(chainId);
  return runSignRequest(held.provider, address, request, undefined, chainId);
}

export function startWallet(): () => void {
  const again = () => void offer();
  const stop = made.watch(again);
  window.addEventListener('eip6963:requestProvider', again);
  wallet.start();
  again();
  return () => {
    stop();
    window.removeEventListener('eip6963:requestProvider', again);
    wallet.stop();
  };
}
