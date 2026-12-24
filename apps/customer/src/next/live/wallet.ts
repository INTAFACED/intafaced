import { announce } from '../../features/protocol/embedded-wallet/embedded-provider';
import { runSignRequest, type SignRequest, type SignResult } from '../../features/protocol/plain';
import { firstAddress, type DiscoveredWallet } from '../../shared/eip1193';
import type { Refused } from '../plug';
import { cell } from './cell';
import { chosenOf } from './chosen';
import { choice, made, madeWallet, userId, wallet, walletNow } from './services';
import type { Get } from './store';

const OWN = 'INTAFACED wallet';
/** Once a page: a person who closes their wallet keeps it closed. */
let opened = false;
/** The one we announced ourselves. Any extension can take its name, so only this very provider counts as ours. */
let ours: DiscoveredWallet['provider'] | null = null;
/** They have one of ours, and nothing in this app can open it. */
let shut = false;
/** The card where somebody says which wallet is theirs stands over the page. */
export const picking = cell<boolean>({ is: 'known', value: false, at: 0 });
export const pick = (on: boolean): void => picking.set({ is: 'known', value: on, at: Date.now() });

export const isOurs = (one: DiscoveredWallet): boolean => one.provider === ours;
const LISTEN_MS = 5_000;
/** Whether it lets this page in without a question. */
async function letsIn(one: DiscoveredWallet): Promise<boolean> {
  const late = new Promise<null>((resolve) => setTimeout(resolve, LISTEN_MS, null));
  return firstAddress(await Promise.race([one.provider.request({ method: 'eth_accounts' }), late]).catch(() => null)) !== null;
}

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
  if (walletNow.read().status !== 'disconnected' || opened) return;
  opened = true;
  const other = chosenOf(walletNow.read().wallets, choice.read());
  // the wallet we made for them asks nothing to open: it signs nothing by itself, so nobody has to press for it. Another one is opened only when it asks nothing either.
  if (!other || (await letsIn(other))) await wallet.connect(other ?? one);
}

export const connected = (): string | null => walletNow.read().address?.toLowerCase() ?? null;

/**
 * The one they chose, else the wallet we made for them, else the only other one where none can be made. `choose`: only the person can say. `unread`: nobody
 * has said yet whether we made them one, or it is still on its way, and until then none is offered. Otherwise the press meant for theirs opens MetaMask.
 */
export function suggested(get: Get = (one) => one.read()): DiscoveredWallet | 'unread' | 'choose' {
  const { wallets } = get(walletNow);
  const theirs = chosenOf(wallets, get(choice)) ?? wallets.find(isOurs);
  if (theirs) return theirs;
  const user = get(userId);
  const said = user === null ? null : get(madeWallet(user)).data?.value;
  if (!said || (said.wallet && said.provider && !shut)) return 'unread';
  return wallets.length === 1 && (said.wallet || !said.provider) ? wallets[0]! : 'choose';
}

export async function connect(): Promise<Refused | null> {
  await offer();
  const one = suggested();
  if (one === 'unread') return { refused: 'next.wallet_unread', words: 'Still looking for your wallet. Try again in a moment.' };
  if (one === 'choose') pick(true);
  else await wallet.connect(one);
  return null;
}

/** They trade from this one from now on, also the next time on this device. When it says no, the wallet before it stays. */
export async function use(one: DiscoveredWallet): Promise<'used' | 'declined' | 'silent'> {
  const { status, connected: before } = walletNow.read();
  if (status !== 'connected' || before?.provider !== one.provider) {
    await wallet.connect(one);
    const { status: now, connected: held, problem } = walletNow.read();
    if (now !== 'connected' || held?.provider !== one.provider) {
      if (status === 'connected' && before && now !== 'connected') await wallet.connect(before);
      return problem === 'connectRejected' ? 'declined' : 'silent';
    }
  }
  choice.set(isOurs(one) ? null : one.info.rdns);
  return 'used';
}
/** Opens the wallet that was made a moment ago. */
export async function useOurs(): Promise<void> {
  if (!made.read()?.wallet)
    await new Promise<void>((resolve) => {
      const end = (): void => {
        clearTimeout(late);
        stop();
        resolve();
      };
      const late = setTimeout(end, LISTEN_MS);
      const stop = made.watch(() => {
        if (made.read()?.wallet) end();
      });
    });
  await offer();
  const one = walletNow.read().wallets.find(isOurs);
  if (one) await use(one);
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
