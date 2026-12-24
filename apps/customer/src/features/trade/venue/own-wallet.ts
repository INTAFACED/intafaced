import { EMBEDDED_WALLET_RDNS, useWallet } from '../../protocol';
import { useSession } from '../../session';
import { useWhenSet } from '../../../shared/outside';

const TRIED_KEY = 'if.desk.own-wallet-tried';
let triedUser: string | null = null;
function tried(userId: string): boolean {
  if (triedUser === userId) return true;
  try {
    return sessionStorage.getItem(TRIED_KEY) === userId;
  } catch {
    return false;
  }
}
function markTried(userId: string): void {
  triedUser = userId;
  try {
    sessionStorage.setItem(TRIED_KEY, userId);
  } catch {
    return;
  }
}

export function useOwnMadeWalletConnectedOnEveryDevice(): void {
  const { userId } = useSession();
  const wallet = useWallet();
  const who = userId ?? '';
  const own =
    who !== '' && wallet.status === 'disconnected' && !wallet.problem && !tried(who)
      ? (wallet.wallets.find((entry) => entry.info.rdns === EMBEDDED_WALLET_RDNS) ?? null)
      : null;
  useWhenSet(own, (entry) => {
    if (!who || tried(who)) return;
    markTried(who);
    void wallet.connect(entry);
  });
}
