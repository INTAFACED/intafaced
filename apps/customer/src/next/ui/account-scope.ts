import { useEffect, useState } from 'react';
import type { Known, Looking, Plug, Who } from '../plug.ts';
import type { CopyNow } from '../plug/copy.ts';
import type { Wallets } from '../plug/person.ts';
import { NOT_YET } from '../base/known.ts';
import { useLive } from '../base/use-live.ts';

const known = <T>(read: Known<T>) => ('value' in read ? read.value : null);

/**
 * Identity of the trading account currently in view (user, wallet, copy, or watched address).
 * Null while signed out / visitor (except in watching mode) or while the standing copy or watched account is not yet known.
 */
export function useAccountScopeFor(p: Plug, active = true, forReview = false): string | null {
  const who = known(useLive<Who | null>(active ? p.who : NOT_YET));
  const copy = useLive<CopyNow | null>(active && p.copy ? p.copy.now : NOT_YET);
  const looking = known(useLive<Looking | null>(active && p.looking ? p.looking : NOT_YET));
  const walletRead = useLive<Wallets | null>(active && p.person?.wallets ? p.person.wallets : NOT_YET);
  const wallets = known(walletRead);
  if (!active) return null;
  if (p.mode === 'watching') {
    if (!p.looking) return 'watching';
    return looking?.state === 'open' ? `watching:${looking.address.toLowerCase()}` : null;
  }
  if (!who || who.as === 'visitor') return null;
  // A disconnected wallet hasn't switched to a different one merely because that wallet also exists.
  const wallet = (wallets?.used ?? (forReview ? null : wallets?.made?.address) ?? '').toLowerCase();
  // A review can only compare confirmed accounts. An address arriving late or a missed read is no switch.
  if (forReview && ((p.person?.wallets && (walletRead.is !== 'known' || !wallet)) || (p.copy && copy.is !== 'known'))) return null;
  let copyPart = 'own';
  if (p.copy) {
    if (copy.is !== 'known' && copy.is !== 'old') return null;
    const c = copy.value;
    const made = c && 'made' in c ? c.made : null;
    // Forgetting the public address doesn't change the standing copy.
    if (made) copyPart = forReview ? `copied:${made.copied}` : `copied:${made.copied}:${(made.address ?? '').toLowerCase()}`;
  }
  if (forReview) return `${p.mode}:${wallet}:${copyPart}`;
  return `${p.mode}:${who.name ?? ''}:${wallet}:${copyPart}`;
}

/** Once a different account has stood here, returning to the first one cannot revive the same confirmation. */
export function useReviewChanged(p: Plug, submitted: boolean): boolean {
  const account = useAccountScopeFor(p, true, true);
  const [opened, remember] = useState(account);
  const [retired, retire] = useState(false);
  const changed = opened !== null && account !== null && opened !== account;
  useEffect(() => {
    if (opened === null && account !== null) remember(account);
    if (changed && !submitted) retire(true);
  }, [account, opened, changed, submitted]);
  return changed || (!submitted && retired);
}
