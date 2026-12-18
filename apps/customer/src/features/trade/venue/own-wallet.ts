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
}
