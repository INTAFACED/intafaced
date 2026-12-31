/** A late read tells us whose review this is. Only two different confirmed values establish a switch. */
import { useEffect, useState } from 'react';
import { NOT_YET } from '../base/known.ts';
import { useLive } from '../base/use-live.ts';
import type { Plug } from '../plug.ts';

function useChanged(value: string | null): boolean {
  const [opened, remember] = useState(value);
  useEffect(() => {
    if (opened === null && value !== null) remember(value);
  }, [opened, value]);
  return opened !== null && value !== null && opened !== value;
}

/** Whoever was signed in here has gone, in this tab or in another one. Somebody who signs in with a review open keeps it. */
function useSignedOut(p: Plug): boolean {
  const who = useLive(p.who);
  const as = who.is === 'known' ? who.value.as : null;
  const [person, saw] = useState(as === 'person');
  useEffect(() => {
    if (as === 'person') saw(true);
  }, [as]);
  return person && as === 'visitor';
}

/** A wallet can switch while its copy is still loading, and the copy can change behind the same wallet.
 * A submitted order keeps its outcome. An unsent confirmation cannot revive even if the first account returns.
 */
export function useReviewChanged(p: Plug, submitted: boolean): boolean {
  const wallets = useLive(p.person?.wallets ?? NOT_YET);
  const copy = useLive(p.copy?.now ?? NOT_YET);
  const looking = useLive(p.looking ?? NOT_YET);
  // A disconnected wallet isn't a switch to a built-in wallet. Forgetting an address doesn't change the standing copy.
  const walletChanged = useChanged(wallets.is === 'known' ? wallets.value.used?.toLowerCase() || null : null);
  const made = copy.is === 'known' && 'made' in copy.value ? copy.value.made : null;
  // Until the exchange has said what it is, there is no copy to ask about: that isn't "their own account" yet, and the kind of money no switch.
  const copyChanged = useChanged(copy.is !== 'known' ? null : made ? String(made.copied) : 'own');
  const viewChanged = useChanged(looking.is === 'known' && looking.value?.state === 'open' ? looking.value.address.toLowerCase() : null);
  const modeChanged = useChanged(p.mode === 'watching' ? 'watching' : 'trading');
  // The review still names what they have, and somebody else may sit here now.
  const signedOut = useSignedOut(p);
  const changed = modeChanged || (p.mode === 'watching' ? viewChanged : walletChanged || copyChanged || signedOut);
  const [retired, retire] = useState(false);
  useEffect(() => {
    if (changed && !submitted) retire(true);
  }, [changed, submitted]);
  return changed || (!submitted && retired);
}
