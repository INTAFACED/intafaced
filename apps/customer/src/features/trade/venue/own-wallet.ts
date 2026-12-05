import { EMBEDDED_WALLET_RDNS, useWallet } from '../../protocol';
import { useWhenSet } from '../../../shared/outside';

const TRIED_KEY = 'if.desk.own-wallet-tried';
let triedHere = false;
function tried(): boolean {
  if (triedHere) return true;
  try {
    return sessionStorage.getItem(TRIED_KEY) === '1';
  } catch {
    return false;
  }
}
function markTried(): void {
  triedHere = true;
  try {
    sessionStorage.setItem(TRIED_KEY, '1');
  } catch {
    return;
  }
}

/**
 * A wallet made on a laptop is the phone's too. On a desk, the signed-in person's own made INTAFACED wallet connects
 * itself when nothing else is connected or being restored, once per tab, so a person who disconnects it keeps that.
 * Once connected it is put on the desk's network too: a new tab, or another device, starts it on the app's network,
 * where the desk would hide the person's open positions until they pressed Switch network. Switching
 * the person's own wallet asks nothing and signs nothing; another wallet's network is the person's to switch, in that
 * wallet, so it is left alone. It is asked once for each address and network the wallet is found on.
 */
export function useOwnMadeWalletConnectedOnEveryDevice(): void {
  const wallet = useWallet();
  const own =
    wallet.status === 'disconnected' && !wallet.problem && !tried()
      ? (wallet.wallets.find((entry) => entry.info.rdns === EMBEDDED_WALLET_RDNS) ?? null)
      : null;
  useWhenSet(own, (entry) => {
    if (tried()) return;
    markTried();
    void wallet.connect(entry);
  });
  const offNetwork =
    wallet.status === 'connected' && wallet.connected?.info.rdns === EMBEDDED_WALLET_RDNS && wallet.guard?.ok === false
      ? `${wallet.address ?? ''}:${wallet.chainId ?? ''}`
      : null;
  useWhenSet(offNetwork, () => void wallet.switchNetwork());
}
