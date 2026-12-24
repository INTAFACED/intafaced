import { announce } from '../../features/protocol/embedded-wallet/embedded-provider';
import { runSignRequest, type SignRequest, type SignResult } from '../../features/protocol/plain';
import type { DiscoveredWallet } from '../../shared/eip1193';
import type { Refused } from '../plug';
import { made, madeWallet, userId, wallet, walletNow } from './services';
import type { Get } from './store';

const OWN = 'INTAFACED wallet';
/** Once a page: a person who closes their wallet keeps it closed. */
let opened = false;
/** The one we announced ourselves. Any extension can take its name, so only this very provider counts as ours. */
let ours: DiscoveredWallet['provider'] | null = null;
/** They have one of ours, and nothing in this app can open it. */
let shut = false;

/** The wallet INTAFACED made for this person stands beside the ones their browser brings, as in every other wallet list. */
async function offer(): Promise<void> {
  const own = made.read();
  if (!own?.provider || !own.wallet) return;
  const { announcedWallet } = await import('../../features/protocol/embedded-wallet/announced-wallet');
  const one = announcedWallet(own.provider, own.wallet, OWN);
  shut = !one;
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

/**
 * The wallet we made for them when there is one, else the only other one. More than one other: the person picks. `unread`: nobody has said yet
 * whether we made them one, or it is still on its way, and until then none is offered. Otherwise the press meant for theirs opens MetaMask.
 */
export function suggested(get: Get = (one) => one.read()): DiscoveredWallet | 'unread' | null {
  const { wallets } = get(walletNow);
  const own = wallets.find((one) => one.provider === ours);
  if (own) return own;
  const user = get(userId);
  const said = user === null ? null : get(madeWallet(user)).data?.value;
  if (!said || (said.wallet && said.provider && !shut)) return 'unread';
  return wallets.length === 1 ? wallets[0]! : null;
}

export async function connect(): Promise<Refused | null> {
  await offer();
  const one = suggested();
  if (one === 'unread') return { refused: 'next.wallet_unread', words: 'Still looking for your wallet. Try again in a moment.' };
  if (one) await wallet.connect(one);
  return null;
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
